import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "vitest";
import { searchDocuments } from "../src/sqlite.js";
import { runSearchRelevanceContract } from "./relevance-contract.js";

let database: DatabaseSync | null = null;

afterEach(() => {
  database?.close();
  database = null;
});

describe("shared search relevance contract", () => {
  it("passes against SQLite FTS5; the same contract is exported for PostgreSQL integration", async () => {
    database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../src/schema.sqlite.sql", import.meta.url), "utf8"));
    const insert = database.prepare(
      `INSERT INTO search_document (id, kind, title, body, content_hash, source_version)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    insert.run("genesis-opening", "bible", "Genesis 1:1", "In the beginning God created the heavens and the earth.", "h1", "v1");
    insert.run("psalm-shepherd", "bible", "Psalm 23:1", "The Lord is my shepherd; I shall not want.", "h2", "v1");
    insert.run("grace-mercy", "commentary", "Grace and mercy", "Grace is freely given; mercy meets us in need.", "h3", "v1");
    insert.run("false-positive", "sermon", "A different passage", "Other words, unrelated to the search examples.", "h4", "v1");

    await runSearchRelevanceContract(async (query) => searchDocuments(database!, query));
  });
});
