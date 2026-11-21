import { gzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importInterlinearArchive } from "../src/interlinear.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("importInterlinearArchive", () => {
  it("normalizes interlinear words", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-interlinear-"));
    const filePath = path.join(temporaryDirectory, "demo.json.gz");
    const archive = {
      books: [{ id: "GEN", name: "Genesis", datasetId: "demo" }],
      chapters: [
        {
          book_id: "GEN",
          chapter: 1,
          data: {
            chapter: {
              content: [{ verse: 1, words: [{ pos: 1, language: "hebrew", text: "בְּרֵאשִׁית", strongs: "H7225", gloss: "In the beginning" }] }],
            },
          },
        },
      ],
    };
    await writeFile(filePath, gzipSync(JSON.stringify(archive)));

    const imported = importInterlinearArchive(filePath);

    expect(imported.datasetId).toBe("demo");
    expect(imported.verses[0]?.words[0]?.strongs).toBe("H7225");
    expect(imported.wordCount).toBe(1);
  });
});
