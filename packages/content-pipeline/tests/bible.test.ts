import { gzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importBibleArchive } from "../src/bible.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("importBibleArchive", () => {
  it("normalizes a compressed Bible archive", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-bible-"));
    const filePath = path.join(temporaryDirectory, "demo_translation.json.gz");
    const archive = {
      translation_id: "DEMO",
      books: [{ id: "GEN", name: "Genesis" }],
      chapters: [
        {
          book_id: "GEN",
          chapter: 1,
          data: {
            chapter: {
              content: [
                { type: "heading", content: ["The Beginning"] },
                {
                  type: "verse",
                  number: 1,
                  content: [
                    "In the beginning.",
                    { lineBreak: true },
                    "Continues below.",
                    { text: "A poem line.", poem: 1 },
                    { text: "The next line.", poem: 2 },
                  ],
                },
                { type: "verse", number: 2, content: [{ text: "And then.", red: true }] },
              ],
            },
          },
        },
      ],
    };
    await writeFile(filePath, gzipSync(JSON.stringify(archive)));

    const imported = importBibleArchive(filePath);

    expect(imported.translationId).toBe("DEMO");
    expect(imported.books).toEqual([{ id: "GEN", name: "Genesis" }]);
    expect(imported.chapters).toHaveLength(1);
    expect(imported.chapters[0]?.blocks[1]?.verses?.[1]?.segments[0]).toEqual({
      text: "And then.",
      red: true,
      bold: false,
    });
    expect(imported.chapters[0]?.blocks[1]?.verses?.[0]?.segments.map((segment) => segment.text)).toEqual([
      "In the beginning.",
      "\n",
      "Continues below.",
      "A poem line.",
      "\n",
      "The next line.",
    ]);
  });
});
