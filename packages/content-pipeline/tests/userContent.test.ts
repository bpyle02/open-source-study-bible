import { gzipSync } from "node:zlib";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importUserContent, importVerseMarkup } from "../src/userContent.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("importVerseMarkup", () => {
  it("parses verse markup keys", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-markup-"));
    const filePath = path.join(temporaryDirectory, "verse-markup.json.gz");
    await writeFile(filePath, gzipSync(JSON.stringify({ version: 1, verses: { "BSB|GEN|1|1": { highlight: "#fff2a8" } } })));

    const imported = await importVerseMarkup(filePath);

    expect(imported.entries[0]?.translationId).toBe("BSB");
    expect(imported.entries[0]?.markup).toEqual({ highlight: "#fff2a8" });
  });
});

describe("importUserContent", () => {
  it("imports private markup and user archives", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-user-"));
    const root = temporaryDirectory;
    await mkdir(path.join(root, "markup"), { recursive: true });
    await writeFile(path.join(root, "markup", "verse-markup.json.gz"), gzipSync(JSON.stringify({ version: 1, verses: {} })));
    await mkdir(path.join(root, "commentaries"), { recursive: true });
    await writeFile(
      path.join(root, "commentaries", "user-demo.json.gz"),
      gzipSync(JSON.stringify({
        metadata: { title: "Demo", author: "User", date_written: "2026" },
        books: [{ id: "GEN", name: "Genesis" }],
        chapters: { "GEN 1": { number: 1, content: [{ type: "verse", number: 1, content: "Note" }] } },
      })),
    );

    const imported = await importUserContent(root);

    expect(imported.commentaries).toHaveLength(1);
    expect(imported.markup.entries).toHaveLength(0);
  });
});
