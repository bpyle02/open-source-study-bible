import { gzipSync, gunzipSync } from "node:zlib";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { activateBundle, buildLocalBundle, buildPublicBundle, verifyActiveBundle, verifyBundle } from "../src/bundle.js";
import { searchDocuments } from "@ossb/search";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("public library bundles", () => {
  it("builds a reproducible allowlisted bundle and atomically activates it", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-bundle-"));
    const root = path.join(temporaryDirectory, "sources");
    const output = path.join(temporaryDirectory, "bundles");
    await mkdirPath(path.join(root, "bibles"));
    await mkdirPath(path.join(root, "commentaries"));

    const bible = {
      translation_id: "BSB",
      books: [{ id: "GEN", name: "Genesis" }],
      chapters: [{
        book_id: "GEN",
        chapter: 1,
        data: { chapter: { number: 1, content: [{ type: "verse", number: 1, content: ["In the beginning"] }] } },
      }],
    };
    await writeFile(path.join(root, "bibles", "engwebp_translation.json.gz"), gzipSync(JSON.stringify({ ...bible, translation_id: "ENGWEBP" })));
    await writeFile(path.join(root, "commentaries", "guzik.json.gz"), gzipSync(JSON.stringify({
      metadata: { title: "Local", author: "Local", date_written: "2020" },
      books: [],
      chapters: [],
    })));
    await writeFile(path.join(root, "commentaries", "user-private.json.gz"), gzipSync(JSON.stringify({
      metadata: { title: "Private", author: "Owner", date_written: "2020" },
      books: [],
      chapters: [],
    })));

    const bundle = await buildPublicBundle(root, output);
    const repeated = await buildPublicBundle(root, output);
    expect(bundle.bundleId).toMatch(/^[a-f0-9]{64}$/);
    expect(repeated.bundleId).toBe(bundle.bundleId);
    expect(bundle.sources.map((source) => source.id)).toEqual(["engwebp"]);
    expect(bundle.sources.every((source) => source.releaseScope === "public")).toBe(true);
    expect(await verifyBundle(path.join(output, bundle.bundleId))).toMatchObject({
      bundleId: bundle.bundleId,
      bundleSchemaVersion: 2,
    });
    const library = new DatabaseSync(path.join(output, bundle.bundleId, "library.sqlite"), { readOnly: true });
    try {
      expect(searchDocuments(library, '"in the beginning"').map((result) => result.documentId)).toEqual([
        "bible:ENGWEBP:GEN:1:1",
      ]);
      expect(searchDocuments(library, "private")).toHaveLength(0);
    } finally {
      library.close();
    }

    const activation = await activateBundle(output, bundle.bundleId);
    expect(activation.bundleId).toBe(bundle.bundleId);
    expect((await verifyActiveBundle(output)).bundleId).toBe(bundle.bundleId);

    bible.chapters[0]!.data.chapter.content[0]!.content = ["In the beginning, God created."];
    await writeFile(path.join(root, "bibles", "engwebp_translation.json.gz"), gzipSync(JSON.stringify({ ...bible, translation_id: "ENGWEBP" })));
    const nextBundle = await buildPublicBundle(root, output);
    expect(nextBundle.bundleId).not.toBe(bundle.bundleId);
    await activateBundle(output, nextBundle.bundleId);
    expect((await verifyActiveBundle(output)).bundleId).toBe(nextBundle.bundleId);

    const activePointer = JSON.parse(await readFile(path.join(output, "active.json"), "utf8")) as { bundleId: string };
    expect(activePointer.bundleId).toBe(nextBundle.bundleId);
  });

  it("builds a marked local bundle for non-public sources without changing public release rules", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-local-bundle-"));
    const root = path.join(temporaryDirectory, "sources");
    const output = path.join(temporaryDirectory, "bundles");
    await mkdirPath(path.join(root, "bibles"));
    await mkdirPath(path.join(root, "commentaries"));

    await writeFile(path.join(root, "bibles", "engwebp_translation.json.gz"), gzipSync(JSON.stringify({
      translation_id: "ENGWEBP",
      books: [],
      chapters: [],
    })));
    await writeFile(path.join(root, "commentaries", "guzik.json.gz"), gzipSync(JSON.stringify({
      metadata: { title: "Local", author: "Local", date_written: "2020" },
      books: [],
      chapters: [],
    })));

    const publicBundle = await buildPublicBundle(root, output);
    expect(publicBundle.sources.map((source) => source.id)).toEqual(["engwebp"]);
    expect(publicBundle.distribution).toBeUndefined();

    const skipped: string[] = [];
    const localBundle = await buildLocalBundle(root, output, {
      onSkip: (source, reason) => skipped.push(`${source.id}: ${reason}`),
    });
    expect(localBundle.distribution).toBe("local");
    expect(localBundle.sources.map((source) => source.id)).toEqual(["engwebp", "guzik"]);
    expect(localBundle.sources.find((source) => source.id === "guzik")?.releaseScope).toBe("local-only");
    expect(skipped).toEqual([]);
    expect((await verifyBundle(path.join(output, localBundle.bundleId))).distribution).toBe("local");
  });

  it("reuses cached normalized content for unchanged sources", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-cache-"));
    const root = path.join(temporaryDirectory, "sources");
    const output = path.join(temporaryDirectory, "bundles");
    await mkdirPath(path.join(root, "bibles"));
    await writeFile(path.join(root, "bibles", "engwebp_translation.json.gz"), gzipSync(JSON.stringify({
      translation_id: "ENGWEBP",
      books: [],
      chapters: [],
    })));

    const first = await buildPublicBundle(root, output);
    const cacheDirectory = path.join(output, ".cache", "normalized");
    const cacheFiles = await readdir(cacheDirectory);
    expect(cacheFiles).toHaveLength(1);

    // Poison the cache entry: a rebuild must read it instead of reparsing.
    const cachePath = path.join(cacheDirectory, cacheFiles[0]!);
    const cached = JSON.parse(gunzipSync(await readFile(cachePath)).toString("utf8")) as { translationId: string };
    cached.translationId = "CACHED";
    await writeFile(cachePath, gzipSync(`${JSON.stringify(cached)}\n`));

    const second = await buildPublicBundle(root, output);
    expect(second.bundleId).not.toBe(first.bundleId);
    const source = second.sources[0]!;
    const content = await readFile(path.join(output, second.bundleId, ...source.path.split("/")), "utf8");
    expect(content).toContain("CACHED");
  });

  it("detects modified bundle contents before activation", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-bundle-integrity-"));
    const root = path.join(temporaryDirectory, "sources");
    const output = path.join(temporaryDirectory, "bundles");
    await mkdirPath(path.join(root, "bibles"));
    await writeFile(path.join(root, "bibles", "engwebp_translation.json.gz"), gzipSync(JSON.stringify({
      translation_id: "ENGWEBP",
      books: [],
      chapters: [],
    })));
    const bundle = await buildPublicBundle(root, output);
    const bundleRoot = path.join(output, bundle.bundleId);
    const artifact = path.join(bundleRoot, bundle.sources[0]!.path);
    await writeFile(artifact, "tampered");
    await expect(verifyBundle(bundleRoot)).rejects.toThrow("Bundle content hash mismatch");
    await expect(activateBundle(output, bundle.bundleId)).rejects.toThrow("Bundle content hash mismatch");
  });
});

async function mkdirPath(directory: string): Promise<void> {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(directory, { recursive: true });
}

