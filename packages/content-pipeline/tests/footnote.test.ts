import { gzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importFootnoteArchive } from "../src/footnote.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("importFootnoteArchive", () => {
  it("normalizes external footnotes", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-footnote-"));
    const filePath = path.join(temporaryDirectory, "bsb_footnotes.json.gz");
    const archive = {
      translation_id: "BSB",
      footnotes: [{ book_id: "GEN", chapter: 1, noteId: 1, caller: "+", text: "Note", reference: { chapter: 1, verse: 2 } }],
    };
    await writeFile(filePath, gzipSync(JSON.stringify(archive)));

    const imported = importFootnoteArchive(filePath);

    expect(imported.footnotes[0]?.id).toBe("BSB|GEN|1|1");
    expect(imported.footnotes[0]?.reference).toEqual({ chapter: 1, verse: 2 });
  });
});
