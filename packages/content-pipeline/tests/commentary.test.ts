import { gzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importCommentaryArchive } from "../src/commentary.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("importCommentaryArchive", () => {
  it("normalizes array-form chapters and book introductions", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-commentary-"));
    const filePath = path.join(temporaryDirectory, "demo.json.gz");
    const archive = {
      metadata: { title: "Demo", author: "Author", date_written: "2026" },
      books: [{ id: "GEN", name: "Genesis", introduction: "Book intro" }],
      chapters: [
        {
          book_id: "GEN",
          chapter: 1,
          data: {
            chapter: {
              content: [
                { type: "verse", number: 1, content: ["Verse note"] },
                { type: "introduction", content: ["Chapter intro"] },
              ],
            },
          },
        },
      ],
    };
    await writeFile(filePath, gzipSync(JSON.stringify(archive)));

    const imported = importCommentaryArchive(filePath, "demo");

    expect(imported.title).toBe("Demo");
    expect(imported.bookIntroductions).toEqual([{ bookId: "GEN", text: "Book intro" }]);
    expect(imported.chapters[0]?.entries).toEqual([
      { verse: 1, verses: [1], text: "Verse note", format: "markdown", kind: "verse" },
      { verse: null, verses: [], text: "Chapter intro", format: "markdown", kind: "introduction" },
    ]);
  });

  it("normalizes map-form chapters", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-commentary-"));
    const filePath = path.join(temporaryDirectory, "demo.json.gz");
    const archive = {
      metadata: { title: "Demo", author: "Author", date_written: "2026" },
      books: [{ id: "GEN", name: "Genesis" }],
      chapters: {
        "GEN 1": {
          number: 1,
          content: [{ type: "verse", number: 1, content: "Verse note" }],
        },
      },
    };
    await writeFile(filePath, gzipSync(JSON.stringify(archive)));

    const imported = importCommentaryArchive(filePath, "demo");
    expect(imported.chapters[0]?.entries[0]?.text).toBe("Verse note");
  });
});
