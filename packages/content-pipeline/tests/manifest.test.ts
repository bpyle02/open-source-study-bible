import { gzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildManifest } from "../src/manifest.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("buildManifest", () => {
  it("discovers gzip sources, hashes them, and classifies release scope", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-manifest-"));
    const root = temporaryDirectory;
    await writeFile(path.join(root, "placeholder"), "");
    await mkdirNested(path.join(root, "bibles"));
    await writeFile(path.join(root, "bibles", "bsb_translation.json.gz"), gzipSync("bible-bytes"));
    await writeFile(path.join(root, "bibles", "engwebp_translation.json.gz"), gzipSync("web-bytes"));
    await mkdirNested(path.join(root, "commentaries"));
    await writeFile(path.join(root, "commentaries", "guzik.json.gz"), gzipSync("guzik-bytes"));
    await writeFile(path.join(root, "commentaries", "user-test.json.gz"), gzipSync("private-bytes"));
    await writeFile(path.join(root, "README.md"), "ignored");

    const manifest = await buildManifest(root, { includeHashesAndSizes: true });
    const repeated = await buildManifest(root, { includeHashesAndSizes: true });
    expect(repeated.contentHash).toBe(manifest.contentHash);
    expect(repeated.generatedAt).not.toBe("");
    expect((await buildManifest(root, { includeHashesAndSizes: false })).contentHash).toBeNull();

    expect(manifest.sources.map((source) => source.path)).toEqual([
      "bibles/bsb_translation.json.gz",
      "bibles/engwebp_translation.json.gz",
      "commentaries/guzik.json.gz",
      "commentaries/user-test.json.gz",
    ]);

    const bsb = manifest.sources.find((source) => source.id === "bsb");
    expect(bsb?.releaseScope).toBe("unresolved");
    expect(bsb?.licenseStatus).toBe("verified-public-domain");
    expect(bsb?.sha256).toHaveLength(64);
    expect(bsb?.expandedBytes).toBeGreaterThan(0);

    const engwebp = manifest.sources.find((source) => source.id === "engwebp");
    expect(engwebp?.releaseScope).toBe("public");

    const guzik = manifest.sources.find((source) => source.id === "guzik");
    expect(guzik?.releaseScope).toBe("local-only");
    expect(guzik?.licenseStatus).toBe("permission-required");

    const privateSource = manifest.sources.find((source) => source.id === "user-test");
    expect(privateSource?.private).toBe(true);
    expect(privateSource?.releaseScope).toBe("private");
  });

  it("uses canonical public IDs for legacy BSB archive names", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-manifest-aliases-"));
    const root = temporaryDirectory;
    await mkdirNested(path.join(root, "interlinear"));
    await mkdirNested(path.join(root, "footnotes"));
    await writeFile(path.join(root, "interlinear", "bsb_interlinear.json.gz"), gzipSync("{}"));
    await writeFile(path.join(root, "footnotes", "bsb_footnotes.json.gz"), gzipSync("{}"));

    const manifest = await buildManifest(root, { includeHashesAndSizes: false });
    expect(manifest.sources.map((source) => [source.id, source.licenseStatus, source.releaseScope])).toEqual([
      ["bsb-footnotes", "verified-public-domain", "unresolved"],
      ["bsb-interlinear", "verified-public-domain", "unresolved"],
    ]);
  });
});

async function mkdirNested(directory: string): Promise<void> {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(directory, { recursive: true });
}
