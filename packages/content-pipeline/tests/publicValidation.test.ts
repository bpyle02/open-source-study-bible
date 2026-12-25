import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPublicValidationReport } from "../src/publicValidation.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("allowlisted source validation", () => {
  it("compares public Bible import counts to the read-only legacy cache and ignores private sources", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-public-validation-"));
    const root = temporaryDirectory;
    const bibleDirectory = path.join(root, "bibles");
    const commentaryDirectory = path.join(root, "commentaries");
    await mkdirPath(bibleDirectory);
    await mkdirPath(commentaryDirectory);
    await writeFile(path.join(bibleDirectory, "engwebp_translation.json.gz"), gzipSync(JSON.stringify({
      translation_id: "ENGWEBP",
      books: [{ id: "GEN", name: "Genesis" }],
      chapters: [{
        book_id: "GEN",
        chapter: 1,
        data: { chapter: { content: [{ type: "verse", number: 1, content: ["Beginning"] }] } },
      }],
    })));
    await writeFile(path.join(commentaryDirectory, "guzik.json.gz"), gzipSync(JSON.stringify({
      metadata: { title: "Local", author: "Local", date_written: "2020" },
      books: [],
      chapters: [],
    })));
    await writeFile(path.join(commentaryDirectory, "user-private.json.gz"), gzipSync("{}"));

    const databasePath = path.join(root, "cache.sqlite3");
    const database = new DatabaseSync(databasePath);
    database.exec(`
      CREATE TABLE bible_books (translation_id TEXT);
      CREATE TABLE bible_chapters (translation_id TEXT);
      INSERT INTO bible_books VALUES ('ENGWEBP');
      INSERT INTO bible_chapters VALUES ('ENGWEBP');
    `);
    database.close();

    const report = await buildPublicValidationReport(root, databasePath);
    expect(report.summary).toMatchObject({
      publicSources: 1,
      matches: 1,
      mismatches: 0,
      status: "pass",
    });
    expect(report.sources.map((source) => source.sourceId)).toEqual(["engwebp"]);
  });
});

async function mkdirPath(directory: string): Promise<void> {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(directory, { recursive: true });
}
