import { gzipSync } from "node:zlib";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { activateBundle, buildPublicBundle, verifyActiveBundle, verifyBundle } from "../src/bundle.js";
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
    await writeFile(path.join(root, "bibles", "bsb_translation.json.gz"), gzipSync(JSON.stringify(bible)));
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
    expect(bundle.sources.map((source) => source.id)).toEqual(["bsb"]);
    expect(bundle.sources.every((source) => source.releaseScope === "public")).toBe(true);
    expect(await verifyBundle(path.join(output, bundle.bundleId))).toMatchObject({
      bundleId: bundle.bundleId,
      bundleSchemaVersion: 2,
    });
    const library = new DatabaseSync(path.join(output, bundle.bundleId, "library.sqlite"), { readOnly: true });
    try {
      expect(searchDocuments(library, '"in the beginning"').map((result) => result.documentId)).toEqual([
        "bible:BSB:GEN:1:1",
      ]);
      expect(searchDocuments(library, "private")).toHaveLength(0);
    } finally {
      library.close();
    }

    const activation = await activateBundle(output, bundle.bundleId);
    expect(activation.bundleId).toBe(bundle.bundleId);
    expect((await verifyActiveBundle(output)).bundleId).toBe(bundle.bundleId);

    bible.chapters[0]!.data.chapter.content[0]!.content = ["In the beginning, God created."];
    await writeFile(path.join(root, "bibles", "bsb_translation.json.gz"), gzipSync(JSON.stringify(bible)));
    const nextBundle = await buildPublicBundle(root, output);
    expect(nextBundle.bundleId).not.toBe(bundle.bundleId);
    await activateBundle(output, nextBundle.bundleId);
    expect((await verifyActiveBundle(output)).bundleId).toBe(nextBundle.bundleId);

    const activePointer = JSON.parse(await readFile(path.join(output, "active.json"), "utf8")) as { bundleId: string };
    expect(activePointer.bundleId).toBe(nextBundle.bundleId);
  });

  it("detects modified bundle contents before activation", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-bundle-integrity-"));
    const root = path.join(temporaryDirectory, "sources");
    const output = path.join(temporaryDirectory, "bundles");
    await mkdirPath(path.join(root, "bibles"));
    await writeFile(path.join(root, "bibles", "bsb_translation.json.gz"), gzipSync(JSON.stringify({
      translation_id: "BSB",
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
