import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { importBibleArchive } from "./bible.js";
import { importCommentaryArchive } from "./commentary.js";
import { importCrossReferenceArchive } from "./crossReference.js";
import { importFootnoteArchive } from "./footnote.js";
import { importInterlinearArchive } from "./interlinear.js";
import { importSermonArchive } from "./sermon.js";
import { importEswordHeadings, importEswordLexicon, isEswordModuleEncrypted, isEswordModulePath } from "./esword.js";
import { buildManifest } from "./manifest.js";
import { isReleaseAllowedSource, type SourceKind, type SourceRecord } from "./sources.js";
import { indexNormalizedSource } from "./searchDocuments.js";

export const BUNDLE_SCHEMA_VERSION = 2;
export const LIBRARY_SCHEMA_VERSION = 1;

export interface BundleSource {
  readonly id: string;
  readonly kind: SourceKind;
  readonly path: string;
  readonly sourceSha256: string;
  readonly contentSha256: string;
  readonly compressedBytes: number;
  readonly expandedBytes: number;
  readonly licenseStatus: SourceRecord["licenseStatus"];
  readonly releaseScope: SourceRecord["releaseScope"];
  readonly provenance: string;
  readonly licenseUrl: string | null;
  readonly attribution: string | null;
}

export interface BundleManifest {
  readonly bundleSchemaVersion: typeof BUNDLE_SCHEMA_VERSION;
  readonly bundleId: string;
  /** Absent means the legacy/public distribution; local bundles are marked explicitly. */
  readonly distribution?: "public" | "local";
  readonly generatedAt: string;
  readonly sources: readonly BundleSource[];
  readonly artifacts: readonly BundleArtifact[];
}

export interface BundleArtifact {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface BundleActivation {
  readonly pointerSchemaVersion: 1;
  readonly bundleId: string;
  readonly manifestSha256: string;
}

type Normalizer = (source: SourceRecord, absolutePath: string) => unknown;

const NORMALIZERS: Readonly<Partial<Record<SourceKind, Normalizer>>> = {
  bible: (_source, filePath) => importBibleArchive(filePath),
  commentary: (source, filePath) => importCommentaryArchive(filePath, source.id),
  sermon: (source, filePath) => importSermonArchive(filePath, source.id),
  "cross-reference": (_source, filePath) => importCrossReferenceArchive(filePath),
  footnote: (_source, filePath) => importFootnoteArchive(filePath),
  interlinear: (_source, filePath) => importInterlinearArchive(filePath),
  lexicon: (source, filePath) => importEswordLexicon(filePath, source.id),
  headings: (_source, filePath) => importEswordHeadings(filePath),
};

export async function buildPublicBundle(root: string, outputRoot: string): Promise<BundleManifest> {
  return buildBundle(root, outputRoot, {
    distribution: "public",
    selectSource: (source) => isReleaseAllowedSource(source.id) && source.releaseScope === "public" && !source.private,
    onRejected: (source, reason) => {
      throw new Error(`Cannot build a public bundle from ${source.path}: ${reason}`);
    },
    emptyMessage: "No allowlisted public sources were found; refusing to create an empty bundle.",
  });
}

/**
 * Build a bundle for local reading only. Unknown or local-only sources are
 * included when they can be normalized; encrypted modules are skipped with a
 * reason. The manifest is marked `distribution: "local"` so the API refuses to
 * import it without an explicit local-import flag.
 */
export async function buildLocalBundle(
  root: string,
  outputRoot: string,
  options: { onSkip?: (source: SourceRecord, reason: string) => void } = {},
): Promise<BundleManifest> {
  return buildBundle(root, outputRoot, {
    distribution: "local",
    selectSource: (source) => !source.private && source.releaseScope !== "private" && NORMALIZERS[source.kind] !== undefined,
    onRejected: (source, reason) => options.onSkip?.(source, reason),
    emptyMessage: "No readable local sources were found; refusing to create an empty bundle.",
  });
}

interface BuildBundleOptions {
  readonly distribution: "public" | "local";
  readonly selectSource: (source: SourceRecord) => boolean;
  readonly onRejected: (source: SourceRecord, reason: string) => void;
  readonly emptyMessage: string;
}

async function buildBundle(root: string, outputRoot: string, options: BuildBundleOptions): Promise<BundleManifest> {
  const manifest = await buildManifest(root, { includeHashesAndSizes: true });
  const selected = manifest.sources.filter(options.selectSource);

  await mkdir(outputRoot, { recursive: true });
  const stagingPath = await mkdtemp(path.join(outputRoot, ".bundle-staging-"));
  let database: DatabaseSync | null = null;
  try {
    const libraryPath = path.join(stagingPath, "library.sqlite");
    database = new DatabaseSync(libraryPath);
    const searchSchemaPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../search/dist/schema.sqlite.sql",
    );
    database.exec(readFileSync(searchSchemaPath, "utf8"));

    const bundleSources: BundleSource[] = [];
    const usedPaths = new Set<string>();
    for (const source of selected) {
      const normalize = NORMALIZERS[source.kind];
      if (!normalize) {
        options.onRejected(source, `no importer is registered for source kind "${source.kind}"`);
        continue;
      }
      if (source.sha256 === null || source.expandedBytes === null) {
        options.onRejected(source, "source hash/size is missing");
        continue;
      }
      const absolutePath = path.join(root, source.path);
      if (isEswordModulePath(absolutePath) && isEswordModuleEncrypted(absolutePath)) {
        options.onRejected(source, "encrypted/premium e-Sword module");
        continue;
      }
      const relativePath = `content/${source.kind}/${safeFileName(source.id)}.json`;
      if (usedPaths.has(relativePath)) {
        options.onRejected(source, `source maps to the same bundle path as another source: ${relativePath}`);
        continue;
      }

      let value: unknown;
      let content: string | null = null;
      try {
        // Reuse a previously normalized copy of the same source bytes. This is
        // what makes a rebuild after adding one module cheap: unchanged
        // modules are not parsed again.
        const cached = await readNormalizedCache(outputRoot, source.sha256);
        if (cached) {
          content = cached;
          value = JSON.parse(cached) as unknown;
        } else {
          // Import, normalize, and serialize one archive at a time so large
          // source collections do not accumulate in memory.
          value = normalize(source, absolutePath);
        }
      } catch (error) {
        options.onRejected(source, error instanceof Error ? error.message : String(error));
        continue;
      }
      usedPaths.add(relativePath);
      try {
        indexNormalizedSource(source, value, database, { allowLocalSources: options.distribution === "local" });
      } catch (error) {
        throw new Error(
          `Failed to build the search index for ${source.path}: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }
      if (content === null) {
        content = `${canonicalJson(value)}\n`;
        await writeNormalizedCache(outputRoot, source.sha256, content);
      }
      const contentSha256 = sha256(content);
      const destination = path.join(stagingPath, ...relativePath.split("/"));
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, content, { encoding: "utf8", flag: "wx" });
      bundleSources.push({
        id: source.id,
        kind: source.kind,
        path: relativePath,
        sourceSha256: source.sha256,
        contentSha256,
        compressedBytes: source.compressedBytes,
        expandedBytes: source.expandedBytes,
        licenseStatus: source.licenseStatus,
        releaseScope: source.releaseScope,
        provenance: source.provenance,
        licenseUrl: source.licenseUrl,
        attribution: source.attribution,
      });
    }

    if (bundleSources.length === 0) throw new Error(options.emptyMessage);
    bundleSources.sort((left, right) => left.path.localeCompare(right.path));
    database.close();
    database = null;
    const artifacts: BundleArtifact[] = [{
      path: "library.sqlite",
      sha256: await sha256File(libraryPath),
      bytes: (await stat(libraryPath)).size,
    }];
    const identity: {
      bundleSchemaVersion: typeof BUNDLE_SCHEMA_VERSION;
      distribution?: "public" | "local";
      sources: readonly BundleSource[];
      artifacts: readonly BundleArtifact[];
    } = {
      bundleSchemaVersion: BUNDLE_SCHEMA_VERSION,
      sources: bundleSources,
      artifacts,
    };
    // Preserve the existing public bundle IDs; local bundles include their
    // distribution in the identity so they cannot collide with public bundles.
    if (options.distribution === "local") identity.distribution = "local";
    const bundleId = sha256(canonicalJson(identity));
    const bundleManifest: BundleManifest = {
      bundleSchemaVersion: BUNDLE_SCHEMA_VERSION,
      bundleId,
      ...(options.distribution === "local" ? { distribution: "local" as const } : {}),
      generatedAt: new Date().toISOString(),
      sources: bundleSources,
      artifacts,
    };
    await writeFile(
      path.join(stagingPath, "bundle.manifest.json"),
      `${canonicalJson(bundleManifest)}\n`,
      { encoding: "utf8", flag: "wx" },
    );

    const existingPath = path.join(outputRoot, bundleId);
    if (await exists(existingPath)) {
      await verifyBundle(existingPath);
      await rm(stagingPath, { recursive: true, force: true });
      return bundleManifest;
    }

    await rename(stagingPath, existingPath);
    return bundleManifest;
  } catch (error) {
    database?.close();
    await rm(stagingPath, { recursive: true, force: true });
    throw error;
  }
}

export async function verifyBundle(bundleDirectory: string): Promise<BundleManifest> {
  const manifestPath = path.join(bundleDirectory, "bundle.manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as BundleManifest;
  const distribution = manifest.distribution ?? "public";
  if (
    manifest.bundleSchemaVersion !== BUNDLE_SCHEMA_VERSION ||
    !/^[a-f0-9]{64}$/.test(manifest.bundleId) ||
    (distribution !== "public" && distribution !== "local") ||
    !Array.isArray(manifest.sources) ||
    !Array.isArray(manifest.artifacts)
  ) {
    throw new Error(`Invalid bundle manifest: ${manifestPath}`);
  }

  const identity: {
    bundleSchemaVersion: typeof BUNDLE_SCHEMA_VERSION;
    distribution?: "public" | "local";
    sources: readonly BundleSource[];
    artifacts: readonly BundleArtifact[];
  } = {
    bundleSchemaVersion: manifest.bundleSchemaVersion,
    sources: manifest.sources,
    artifacts: manifest.artifacts,
  };
  if (distribution === "local") identity.distribution = "local";
  const expectedId = sha256(canonicalJson(identity));
  if (expectedId !== manifest.bundleId) {
    throw new Error(`Bundle manifest hash does not match its bundle ID: ${manifestPath}`);
  }

  const root = path.resolve(bundleDirectory);
  const bundleSources = manifest.sources as readonly BundleSource[];
  for (const source of bundleSources) {
    if (
      source.kind === "markup" ||
      source.kind === "user-content" ||
      source.releaseScope === "private" ||
      source.path.startsWith("/") ||
      source.path.includes("\\") ||
      source.path.split("/").some((part) => part === ".." || part === "")) {
      throw new Error(`Unsafe bundle entry: ${source.path}`);
    }
    if (distribution === "public" && (!isReleaseAllowedSource(source.id) || source.releaseScope !== "public")) {
      throw new Error(`Non-public bundle entry in public distribution: ${source.path}`);
    }
    const absolutePath = path.resolve(root, ...source.path.split("/"));
    if (!absolutePath.startsWith(`${root}${path.sep}`)) {
      throw new Error(`Bundle entry escapes its bundle directory: ${source.path}`);
    }
    const contentHash = await sha256File(absolutePath);
    if (contentHash !== source.contentSha256) {
      throw new Error(`Bundle content hash mismatch: ${source.path}`);
    }
  }
  for (const artifact of manifest.artifacts as readonly BundleArtifact[]) {
    if (
      artifact.path.startsWith("/") ||
      artifact.path.includes("\\") ||
      artifact.path.split("/").some((part) => part === ".." || part === "")
    ) {
      throw new Error(`Unsafe bundle artifact path: ${artifact.path}`);
    }
    const absolutePath = path.resolve(root, ...artifact.path.split("/"));
    if (!absolutePath.startsWith(`${root}${path.sep}`)) {
      throw new Error(`Bundle artifact escapes its bundle directory: ${artifact.path}`);
    }
    if ((await sha256File(absolutePath)) !== artifact.sha256) {
      throw new Error(`Bundle artifact hash mismatch: ${artifact.path}`);
    }
    if (artifact.path === "library.sqlite") {
      const library = new DatabaseSync(absolutePath, { readOnly: true });
      try {
        const version = library.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
        if (version?.user_version !== LIBRARY_SCHEMA_VERSION) {
          throw new Error(`Unsupported library database schema version: ${version?.user_version ?? "missing"}`);
        }
        const hasFts = library.prepare(
          "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'search_document_fts'",
        ).get();
        if (!hasFts) throw new Error("Bundle library database is missing its FTS5 search index.");
      } finally {
        library.close();
      }
    }
  }

  return manifest;
}

export async function activateBundle(outputRoot: string, bundleId: string): Promise<BundleActivation> {
  if (!/^[a-f0-9]{64}$/.test(bundleId)) {
    throw new Error("Bundle ID must be a lowercase SHA-256 digest.");
  }
  const bundleDirectory = path.join(outputRoot, bundleId);
  const manifest = await verifyBundle(bundleDirectory);
  if (manifest.bundleId !== bundleId) {
    throw new Error(`Bundle directory ID does not match manifest: ${bundleId}`);
  }

  const manifestSha256 = await sha256File(path.join(bundleDirectory, "bundle.manifest.json"));
  const activation: BundleActivation = {
    pointerSchemaVersion: 1,
    bundleId,
    manifestSha256,
  };
  await mkdir(outputRoot, { recursive: true });
  const pointerPath = path.join(outputRoot, "active.json");
  const temporaryPointer = `${pointerPath}.${randomUUID()}.tmp`;
  await writeFile(temporaryPointer, `${canonicalJson(activation)}\n`, { encoding: "utf8", flag: "wx" });
  await rename(temporaryPointer, pointerPath);
  return activation;
}

export async function verifyActiveBundle(outputRoot: string): Promise<BundleManifest> {
  const pointerPath = path.join(outputRoot, "active.json");
  const activation = JSON.parse(await readFile(pointerPath, "utf8")) as BundleActivation;
  if (activation.pointerSchemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(activation.bundleId)) {
    throw new Error(`Invalid active bundle pointer: ${pointerPath}`);
  }
  const bundleDirectory = path.join(outputRoot, activation.bundleId);
  const manifestPath = path.join(bundleDirectory, "bundle.manifest.json");
  if ((await sha256File(manifestPath)) !== activation.manifestSha256) {
    throw new Error("Active bundle manifest hash does not match its activation pointer.");
  }
  return verifyBundle(bundleDirectory);
}

async function sha256File(filePath: string): Promise<string> {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) digest.update(chunk);
  return digest.digest("hex");
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

// Bump when normalization output changes so old cache entries are ignored.
const NORMALIZED_CACHE_VERSION = 1;

function normalizedCachePath(outputRoot: string, sourceSha256: string): string {
  return path.join(
    outputRoot,
    ".cache",
    "normalized",
    `${NORMALIZED_CACHE_VERSION}-${sourceSha256}.json.gz`,
  );
}

async function readNormalizedCache(outputRoot: string, sourceSha256: string): Promise<string | null> {
  try {
    const compressed = await readFile(normalizedCachePath(outputRoot, sourceSha256));
    return gunzipSync(compressed).toString("utf8");
  } catch {
    return null;
  }
}

async function writeNormalizedCache(outputRoot: string, sourceSha256: string, content: string): Promise<void> {
  const target = normalizedCachePath(outputRoot, sourceSha256);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, gzipSync(content));
}

function safeFileName(value: string): string {
  const safe = value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!safe || safe === "." || safe === "..") {
    throw new Error(`Source ID cannot be used as a bundle path: ${value}`);
  }
  return safe;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
