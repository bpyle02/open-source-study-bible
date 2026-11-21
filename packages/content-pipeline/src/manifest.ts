import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { discoverSources, type SourceRecord } from "./sources.js";

export interface ContentManifest {
  readonly manifestVersion: 1;
  /** Hash of full source inventory; null when fast mode omits source SHA-256s. */
  readonly contentHash: string | null;
  readonly generatedAt: string;
  readonly root: string;
  readonly sources: readonly SourceRecord[];
}

export async function buildManifest(
  root: string,
  options: { includeHashesAndSizes?: boolean } = {},
): Promise<ContentManifest> {
  const sources = await discoverSources(root, options);
  const contentHash = sources.some((source) => source.sha256 === null)
    ? null
    : createHash("sha256").update(JSON.stringify(sources)).digest("hex");
  return {
    manifestVersion: 1,
    contentHash,
    generatedAt: new Date().toISOString(),
    root: path.resolve(root),
    sources,
  };
}

export async function writeManifest(
  manifest: ContentManifest,
  outputPath: string,
): Promise<void> {
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}
