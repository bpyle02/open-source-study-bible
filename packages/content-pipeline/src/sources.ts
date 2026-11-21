import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { createGunzip } from "node:zlib";

export type SourceKind =
  | "bible"
  | "commentary"
  | "sermon"
  | "cross-reference"
  | "footnote"
  | "interlinear"
  | "book-introduction"
  | "markup"
  | "user-content";

export type LicenseStatus =
  | "verified-public-domain"
  | "owner-confirmed-public-domain"
  | "attribution-required"
  | "permission-required"
  | "unresolved";

export type ReleaseScope = "public" | "local-only" | "unresolved" | "private";

export interface SourceRecord {
  readonly id: string;
  readonly kind: SourceKind;
  readonly path: string;
  readonly private: boolean;
  readonly compressedBytes: number;
  readonly expandedBytes: number | null;
  readonly sha256: string | null;
  readonly licenseStatus: LicenseStatus;
  readonly releaseScope: ReleaseScope;
  readonly provenance: string;
  readonly licenseUrl: string | null;
  readonly attribution: string | null;
}

// This list is the engineering release gate. A source is public only when it
// is explicitly present here; unknown IDs fail closed as unresolved.
const PUBLIC_ALLOWLIST = new Set([
  "bsb",
  "bsb-interlinear",
  "bsb-footnotes",
  "engwebp",
  "henry",
  "open-bible_cross_references",
  "tsk_cross_references",
  "calvin",
  "commentary-critical",
  "luther",
]);

export function isReleaseAllowedSource(sourceId: string): boolean {
  return PUBLIC_ALLOWLIST.has(sourceId);
}

const LOCAL_ONLY = new Set(["guzik", "net-translation-notes"]);

const LICENSE_STATUS: Readonly<Record<string, LicenseStatus>> = {
  bsb: "verified-public-domain",
  "bsb-interlinear": "verified-public-domain",
  "bsb-footnotes": "verified-public-domain",
  engwebp: "verified-public-domain",
  henry: "verified-public-domain",
  "open-bible_cross_references": "attribution-required",
  "tsk_cross_references": "owner-confirmed-public-domain",
  calvin: "owner-confirmed-public-domain",
  "commentary-critical": "owner-confirmed-public-domain",
  luther: "owner-confirmed-public-domain",
  guzik: "permission-required",
  "net-translation-notes": "permission-required",
};

const LICENSE_URL: Readonly<Record<string, string>> = {
  bsb: "https://berean.bible/",
  "bsb-interlinear": "https://berean.bible/terms.htm",
  "bsb-footnotes": "https://berean.bible/",
  engwebp: "https://ebible.org/Scriptures/details.php?id=engwebp",
  henry: "https://creativecommons.org/publicdomain/mark/1.0/",
  "open-bible_cross_references": "https://www.openbible.info/labs/cross-references/",
};

const ATTRIBUTION: Readonly<Record<string, string>> = {
  bsb: "Berean Standard Bible; source: https://berean.bible/ (CC0).",
  "bsb-interlinear": "Berean Bible interlinear data; source: https://berean.bible/terms.htm (public domain).",
  "bsb-footnotes": "Berean Standard Bible footnotes; source: https://berean.bible/ (CC0).",
  engwebp: "World English Bible; source: https://ebible.org/Scriptures/details.php?id=engwebp. The WEB name is a trademark; do not label altered text as WEB.",
  henry: "Matthew Henry commentary; Creative Commons Public Domain Mark 1.0: https://creativecommons.org/publicdomain/mark/1.0/.",
  "open-bible_cross_references": "OpenBible.info cross-reference data; retain source attribution and a link to https://www.openbible.info/labs/cross-references/.",
  "tsk_cross_references": "Treasury of Scripture Knowledge; source archive confirmed public domain by the project owner.",
  calvin: "John Calvin commentary; source archive confirmed public domain by the project owner.",
  "commentary-critical": "Jamieson-Fausset-Brown commentary; source archive confirmed public domain by the project owner.",
  luther: "Martin Luther Galatians commentary; source archive confirmed public domain by the project owner.",
};

const PROVENANCE: Readonly<Record<string, string>> = {
  bsb: "HelloAO API (get_bible_translations.py)",
  "bsb-interlinear": "HelloAO API (get_bsb_interlinear.py)",
  "bsb-footnotes": "HelloAO-derived BSB footnote data",
  engwebp: "eBible.org",
  henry: "HelloAO API (get_matthew_henry_commentary.py)",
  gill: "HelloAO API (source URL in archive)",
  "commentary-critical": "HelloAO API (source URL in archive)",
  calvin: "StudyLight (eng/cal)",
  "treasury-of-david": "StudyLight (eng/tod)",
  "spurgeon-commentary": "StudyLight (eng/spe)",
  wesley: "StudyLight (eng/wen)",
  ryle: "StudyLight (eng/ryl) and/or CrossWire SWORD module siryle",
  poole: "CrossWire SWORD module sipoole",
  barnes: "CrossWire SWORD module sibarnes",
  "luther-selected-passages": "CrossWire SWORD module siluthercmt",
  "net-translation-notes": "CrossWire SWORD module sinetnotes",
  "spurgeon-sword": "CrossWire SWORD module sispurgeon",
  guzik: "Enduring Word scraper (scraper_enduring_word.py)",
  tsk: "StudyLight (eng/tsk) and/or CrossWire SWORD module",
  luther: "StudyLight (eng/mlg) and EPUB conversion (convert_luther_epub.py)",
  "spurgeon-sermons": "Converted from Spurgeon sermon JSON (convert_spurgeon_sermons.py)",
  "open-bible_cross_references": "OpenBible.info cross-reference data",
  "tsk_cross_references": "StudyLight (eng/tsk) and/or CrossWire SWORD module",
};

function kindForPath(relativePath: string): SourceKind {
  const normalized = relativePath.toLowerCase();
  if (normalized.startsWith("bibles/")) return "bible";
  if (normalized.startsWith("commentaries/")) return "commentary";
  if (normalized.startsWith("sermons/")) return "sermon";
  if (normalized.startsWith("cross-references/")) return "cross-reference";
  if (normalized.startsWith("footnotes/")) return "footnote";
  if (normalized.startsWith("interlinear/")) return "interlinear";
  if (normalized.startsWith("book-introductions/")) return "book-introduction";
  if (normalized.startsWith("markup/")) return "markup";
  return "user-content";
}

function sourceIdForPath(relativePath: string): string {
  const base = path.basename(relativePath);
  if (base.endsWith("_translation.json.gz")) {
    return base.replace("_translation.json.gz", "").toLowerCase();
  }
  const id = base.replace(/\.json\.gz$|\.gz$/, "").toLowerCase();
  // Keep stable semantic IDs independent of the legacy archive filename style.
  if (id === "bsb_interlinear") return "bsb-interlinear";
  if (id === "bsb_footnotes") return "bsb-footnotes";
  return id;
}

function isPrivatePath(relativePath: string): boolean {
  const base = path.basename(relativePath);
  return base.startsWith("user-") || relativePath.toLowerCase().startsWith("markup/");
}

async function sha256AndExpandedSize(filePath: string): Promise<{
  sha256: string;
  expandedBytes: number;
}> {
  const hash = createHash("sha256");
  let expandedBytes = 0;

  await new Promise<void>((resolve, reject) => {
    const input = createReadStream(filePath);
    const gunzip = createGunzip();
    input.on("data", (chunk) => {
      hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    gunzip.on("data", (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      expandedBytes += buffer.byteLength;
    });
    gunzip.on("end", () => resolve());
    gunzip.on("error", reject);
    input.on("error", reject);
    input.pipe(gunzip);
  });

  return { sha256: hash.digest("hex"), expandedBytes };
}

async function collectFiles(root: string, directory: string): Promise<string[]> {
  const absoluteDirectory = path.join(root, directory);
  let entries;
  try {
    entries = await readdir(absoluteDirectory, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith(".gz")) continue;
    files.push(path.join(directory, entry.name).split(path.sep).join(path.posix.sep));
  }
  return files.sort();
}

export async function discoverSources(
  root: string,
  options: { includeHashesAndSizes?: boolean } = {},
): Promise<SourceRecord[]> {
  const directories = [
    "bibles",
    "commentaries",
    "sermons",
    "cross-references",
    "footnotes",
    "interlinear",
    "book-introductions",
    "markup",
  ];

  const relativePaths = (await Promise.all(directories.map((directory) => collectFiles(root, directory)))).flat();

  const records: SourceRecord[] = [];
  for (const relativePath of relativePaths) {
    const absolutePath = path.join(root, relativePath);
    const fileStat = await stat(absolutePath);
    const id = sourceIdForPath(relativePath);
    const privateFile = isPrivatePath(relativePath);

    let expandedBytes: number | null = null;
    let sha256: string | null = null;
    if (options.includeHashesAndSizes ?? true) {
      const measured = await sha256AndExpandedSize(absolutePath);
      sha256 = measured.sha256;
      expandedBytes = measured.expandedBytes;
    }

    const licenseStatus = LICENSE_STATUS[id] ?? "unresolved";
    const releaseScope: ReleaseScope = privateFile
      ? "private"
      : PUBLIC_ALLOWLIST.has(id)
        ? "public"
        : LOCAL_ONLY.has(id)
          ? "local-only"
          : "unresolved";

    records.push({
      id,
      kind: kindForPath(relativePath),
      path: relativePath,
      private: privateFile,
      compressedBytes: fileStat.size,
      expandedBytes,
      sha256,
      licenseStatus,
      releaseScope,
      provenance: PROVENANCE[id] ?? "Not recorded",
      licenseUrl: LICENSE_URL[id] ?? null,
      attribution: ATTRIBUTION[id] ?? null,
    });
  }

  return records.sort((a, b) => a.path.localeCompare(b.path));
}
