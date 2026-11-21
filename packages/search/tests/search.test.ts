import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { classifySearchQuery, parsePassageReference, parseStrongNumber } from "../src/references.js";
import {
  indexInterlinearVerses,
  indexCrossReferences,
  searchDocuments,
  searchCrossReferences,
  searchQuery,
  searchStrongNumber,
  toFtsQuery,
} from "../src/sqlite.js";

let database: DatabaseSync | null = null;

afterEach(() => {
  database?.close();
  database = null;
});

describe("search intent parsing", () => {
  it("recognizes chapter and verse references, ranges, and book IDs", () => {
    expect(parsePassageReference("John 3:16")).toMatchObject({
      book: { id: "JHN" },
      startChapter: 3,
      startVerse: 16,
      endChapter: 3,
      endVerse: 16,
    });
    expect(parsePassageReference("1 John 2:1-4")).toMatchObject({
      book: { id: "1JN" },
      startChapter: 2,
      startVerse: 1,
      endVerse: 4,
    });
    expect(parsePassageReference("PSA 119")).toMatchObject({
      book: { id: "PSA" },
      startChapter: 119,
      startVerse: null,
    });
    expect(parsePassageReference("John 3:18-4:2")).toMatchObject({
      startChapter: 3,
      startVerse: 18,
      endChapter: 4,
      endVerse: 2,
    });
    expect(parsePassageReference("John 3:16-12")).toBeNull();
  });

  it("normalizes Strong's numbers and classifies them before lexical input", () => {
    expect(parseStrongNumber("h03068")).toEqual({ language: "hebrew", code: "H3068" });
    expect(parseStrongNumber("G3056")).toEqual({ language: "greek", code: "G3056" });
    expect(classifySearchQuery("G3056").type).toBe("strong-number");
    expect(classifySearchQuery("John 3:16").type).toBe("passage");
    expect(classifySearchQuery("love one another").type).toBe("lexical");
  });
});

describe("SQLite FTS search", () => {
  it("supports phrase queries, filters, owner scoping, and stable keyset pages", () => {
    database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../src/schema.sqlite.sql", import.meta.url), "utf8"));
    const insert = database.prepare(
      `INSERT INTO search_document
        (id, kind, source_id, owner_id, title, body, content_hash, source_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insert.run("a", "bible", "bsb", null, "Creation", "In the beginning God created the heavens and the earth.", "hash-a", "v1");
    insert.run("b", "commentary", "henry", null, "Genesis notes", "In the beginning the world was made by God.", "hash-b", "v1");
    insert.run("private", "user-content", null, "owner-1", "Private note", "In the beginning I wrote a private note.", "hash-c", "v1");
    insert.run("c", "bible", "web", null, "Unrelated", "The Lord is my shepherd.", "hash-d", "v1");

    expect(searchDocuments(database, '"in the beginning"').some((result) => result.documentId === "private")).toBe(false);
    const firstPage = searchDocuments(database, '"in the beginning"', { limit: 1, ownerId: "owner-1" });
    expect(firstPage).toHaveLength(1);
    expect(firstPage[0]?.snippet).toContain("In the beginning");
    expect(firstPage[0]?.snippet).not.toContain("<");

    const secondPage = searchDocuments(database, '"in the beginning"', {
      after: { score: firstPage[0]!.score, documentId: firstPage[0]!.documentId },
      ownerId: "owner-1",
    });
    expect(secondPage).toHaveLength(2);
    expect(new Set([firstPage[0]!.documentId, ...secondPage.map((result) => result.documentId)])).toEqual(
      new Set(["a", "b", "private"]),
    );
    expect(searchDocuments(database, '"in the beginning"', { kinds: ["bible"] })).toHaveLength(1);
    expect(searchDocuments(database, '"in the beginning"', { sourceId: "henry" })).toHaveLength(1);
  });

  it("turns untrusted words into an AND query rather than FTS operators", () => {
    expect(toFtsQuery("grace OR mercy")).toBe('"grace" AND "OR" AND "mercy"');
    expect(toFtsQuery('"grace and mercy"')).toBe('"grace and mercy"');
    expect(toFtsQuery("  ")).toBe("");
  });

  it("updates and deletes FTS projections through content triggers", () => {
    database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../src/schema.sqlite.sql", import.meta.url), "utf8"));
    const insert = database.prepare(
      `INSERT INTO search_document
        (id, kind, body, content_hash, source_version)
       VALUES (?, ?, ?, ?, ?)`,
    );
    insert.run("doc", "bible", "light shines in darkness", "hash-1", "v1");
    expect(searchDocuments(database, "light")).toHaveLength(1);

    database.prepare("UPDATE search_document SET body = ?, content_hash = ? WHERE id = ?")
      .run("mercy triumphs", "hash-2", "doc");
    expect(searchDocuments(database, "light")).toHaveLength(0);
    expect(searchDocuments(database, "mercy")).toHaveLength(1);

    database.prepare("DELETE FROM search_document WHERE id = ?").run("doc");
    expect(searchDocuments(database, "mercy")).toHaveLength(0);
  });

  it("routes passage references to range lookups and scopes private passages", () => {
    database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../src/schema.sqlite.sql", import.meta.url), "utf8"));
    database.prepare(
      `INSERT INTO search_document (id, kind, source_id, title, body, content_hash, source_version)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run("john-3", "bible", "bsb", "John 3", "For God so loved the world", "hash", "v1");
    database.prepare(
      `INSERT INTO search_document_passage
         (document_id, book_id, start_chapter, start_verse, end_chapter, end_verse)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run("john-3", "JHN", 3, 16, 3, 17);

    const result = searchQuery(database, "John 3:17");
    expect(result.type).toBe("passage");
    if (result.type === "passage") expect(result.results.map((item) => item.documentId)).toEqual(["john-3"]);
    expect(searchQuery(database, "John 4:1").type).toBe("passage");
    const lexical = searchQuery(database, "world");
    expect(lexical.type).toBe("lexical");
    if (lexical.type === "lexical") expect(lexical.results).toHaveLength(1);
  });

  it("indexes interlinear words and looks up Strong's codes without padding mismatches", () => {
    database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../src/schema.sqlite.sql", import.meta.url), "utf8"));
    const verses = [{
      bookId: "JHN",
      chapter: 1,
      verse: 1,
      words: [
        {
          pos: 1,
          language: "Greek",
          text: "λόγος",
          transliteration: "logos",
          parsing: "N-NSM",
          parsingFull: null,
          strongs: "G3056",
          gloss: "word",
        },
      ],
    }];
    indexInterlinearVerses(database, "bsb-interlinear", verses);
    expect(searchStrongNumber(database, "g03056")).toMatchObject([
      { code: "G3056", bookId: "JHN", chapter: 1, verse: 1, text: "λόγος", gloss: "word" },
    ]);
    expect(searchQuery(database, "G3056").type).toBe("strong-number");

    indexInterlinearVerses(database, "bsb-interlinear", []);
    expect(searchStrongNumber(database, "G3056")).toHaveLength(0);
  });

  it("indexes cross-reference edges separately from lexical documents", () => {
    database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../src/schema.sqlite.sql", import.meta.url), "utf8"));
    indexCrossReferences(database, "tsk", [{
      source: { bookId: "JHN", chapter: 3, verse: 16 },
      target: {
        start: { bookId: "ROM", chapter: 5, verse: 8 },
        end: null,
      },
      targetLabel: "ROM 5:8",
      votes: 2,
    }]);

    expect(searchCrossReferences(database, "JHN", 3, 16)).toMatchObject([{
      sourceId: "tsk",
      source: { bookId: "JHN", chapter: 3, verse: 16 },
      target: { start: { bookId: "ROM", chapter: 5, verse: 8 }, end: null },
    }]);
    expect(searchCrossReferences(database, "JHN", 3, 16, "open-bible")).toHaveLength(0);
  });

  it("offers a bounded one-edit suggestion when lexical search has no exact match", () => {
    database = new DatabaseSync(":memory:");
    database.exec(readFileSync(new URL("../src/schema.sqlite.sql", import.meta.url), "utf8"));
    database.prepare(
      `INSERT INTO search_document (id, kind, body, content_hash, source_version)
       VALUES (?, ?, ?, ?, ?)`,
    ).run("grace", "bible", "Grace and peace to you", "hash", "v1");

    const result = searchQuery(database, "grcae");
    expect(result.type).toBe("lexical");
    if (result.type === "lexical") {
      expect(result.correctedQuery).toBe("grace");
      expect(result.results.map((item) => item.documentId)).toEqual(["grace"]);
    }
  });
});
