import { gzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildLocalBundle } from "@ossb/content-pipeline";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildApiServer, postgresPoolAdapter } from "../src/server.js";
import { importBundleToPostgres } from "../src/importer.js";

const connectionString = process.env.OSSB_TEST_POSTGRES_URL;
const schemaName = `ossb_api_${randomUUID().replaceAll("-", "")}`;

let admin: Client | null = null;
let pool: Pool | null = null;
let app: ReturnType<typeof buildApiServer> | null = null;
let temporaryDirectory: string | null = null;
let bundleId = "";

describe.skipIf(!connectionString)("Fastify read API with PostgreSQL", () => {
  beforeAll(async () => {
    admin = new Client({ connectionString });
    await admin.connect();
    await admin.query(`CREATE SCHEMA "${schemaName}"`);
    pool = new Pool({ connectionString, options: `-c search_path=${schemaName}` });

    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-api-test-"));
    const sourceRoot = path.join(temporaryDirectory, "sources");
    const bundleRoot = path.join(temporaryDirectory, "bundles");
    await mkdir(path.join(sourceRoot, "bibles"), { recursive: true });
    await mkdir(path.join(sourceRoot, "commentaries"), { recursive: true });
    await mkdir(path.join(sourceRoot, "cross-references"), { recursive: true });
    await mkdir(path.join(sourceRoot, "footnotes"), { recursive: true });
    await mkdir(path.join(sourceRoot, "interlinear"), { recursive: true });
    await writeFile(
      path.join(sourceRoot, "bibles", "bsb_translation.json.gz"),
      gzipSync(JSON.stringify({
        translation_id: "BSB",
        books: [{ id: "GEN", name: "Genesis" }],
        chapters: [{
          book_id: "GEN",
          chapter: 1,
          data: {
            chapter: {
              content: [
                { type: "verse", number: 1, content: ["In the beginning God created."] },
              ],
            },
          },
        }],
      })),
    );
    await writeFile(
      path.join(sourceRoot, "commentaries", "henry.json.gz"),
      gzipSync(JSON.stringify({
        metadata: { title: "Matthew Henry", author: "Matthew Henry", date_written: "1706" },
        books: [{ id: "GEN", name: "Genesis", introduction: "Introduction to Genesis." }],
        chapters: [{
          book_id: "GEN",
          chapter: 1,
          data: {
            chapter: {
              content: [{ type: "verse", number: 1, content: ["God created all things."] }],
            },
          },
        }],
      })),
    );
    await writeFile(
      path.join(sourceRoot, "cross-references", "open-bible_cross_references.json.gz"),
      gzipSync(JSON.stringify({
        source: "open-bible",
        label: "OpenBible",
        references: [
          { source: "JHN.3.16", target: "ROM.5.8", votes: 2 },
          { source: "JHN.3.16", target: "MAT.1.1", votes: 1 },
        ],
        notes: [{ source: "JHN.3.16", text: "A note about God's love." }],
      })),
    );
    await writeFile(
      path.join(sourceRoot, "footnotes", "bsb_footnotes.json.gz"),
      gzipSync(JSON.stringify({
        translation_id: "BSB",
        footnotes: [{
          book_id: "GEN",
          chapter: 1,
          noteId: 1,
          caller: "a",
          text: "A creation note.",
          reference: { chapter: 1, verse: 1 },
        }],
      })),
    );
    await writeFile(
      path.join(sourceRoot, "interlinear", "bsb_interlinear.json.gz"),
      gzipSync(JSON.stringify({
        books: [{ id: "JHN", name: "John", datasetId: "bsb-interlinear" }],
        chapters: [{
          book_id: "JHN",
          chapter: 1,
          data: {
            chapter: {
              content: [{
                verse: 1,
                  words: [
                    {
                      pos: 1,
                      language: "Greek",
                      text: "λόγος",
                      transliteration: "logos",
                      parsing: "N-NSM",
                      parsingFull: "noun nominative singular masculine",
                      strongs: "G3056",
                      gloss: "word",
                    },
                    {
                      pos: 2,
                      language: "Greek",
                      text: "λόγου",
                      transliteration: "logou",
                      parsing: "N-GSM",
                      parsingFull: "noun genitive singular masculine",
                      strongs: "G3056",
                      gloss: "of word",
                    },
                  ],
              }],
            },
          },
        }],
      })),
    );

    // A local bundle is used here because these fixture source IDs are not all
    // on the public allowlist. Local import requires an explicit opt-in, which
    // also exercises the incremental import path with every source kind.
    const bundle = await buildLocalBundle(sourceRoot, bundleRoot);
    bundleId = bundle.bundleId;
    const importResult = await importBundleToPostgres(
      pool,
      path.join(bundleRoot, bundle.bundleId),
      { allowLocalSources: true },
    );
    expect(importResult).toMatchObject({
      bundleId,
      distribution: "local",
      importedSources: 5,
      changedSources: 5,
      removedSources: 0,
      searchDocuments: 5,
      bibleChapters: 1,
      commentaryChapters: 1,
      interlinearWords: 2,
      crossReferences: 2,
    });
    const repeatedImport = await importBundleToPostgres(
      pool,
      path.join(bundleRoot, bundle.bundleId),
      { allowLocalSources: true },
    );
    expect(repeatedImport).toMatchObject({
      bundleId,
      changedSources: 0,
      removedSources: 0,
      searchDocuments: 0,
      bibleChapters: 0,
    });
    app = buildApiServer({ database: postgresPoolAdapter(pool) });
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    if (admin) {
      try {
        await admin.query("DROP SCHEMA IF EXISTS " + `"${schemaName}"` + " CASCADE");
      } finally {
        await admin.end();
        admin = null;
      }
    }
    if (temporaryDirectory) {
      await rm(temporaryDirectory, { recursive: true, force: true });
      temporaryDirectory = null;
    }
  });

  it("serves health, public catalog, passage data, and search from the imported bundle", async () => {
    const health = await app!.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: "ok", activeBundleId: bundleId });

    const library = await app!.inject({ method: "GET", url: "/api/v1/library" });
    expect(library.statusCode).toBe(200);
    const libraryBody = library.json();
    expect(libraryBody).toMatchObject({
      bundle_id: bundleId,
      translations: [{ id: "BSB", title: "BSB" }],
    });
    expect(libraryBody.sources.map((source: { id: string; release_scope: string }) => source.id)).toEqual([
      "bsb",
      "henry",
      "open-bible_cross_references",
      "bsb-footnotes",
      "bsb-interlinear",
    ]);
    // Local imports expose non-public sources too; the public gate itself is
    // covered by the content-pipeline bundle tests.
    expect(libraryBody.sources.map((source: { release_scope: string }) => source.release_scope)).toEqual([
      "unresolved",
      "local-only",
      "public",
      "unresolved",
      "unresolved",
    ]);

    const books = await app!.inject({ method: "GET", url: "/api/v1/bibles/bsb/books" });
    expect(books.json()).toMatchObject({
      translationId: "BSB",
      books: [{ id: "GEN", name: "Genesis", chapters: [1] }],
    });

    const chapter = await app!.inject({ method: "GET", url: "/api/v1/bibles/BSB/GEN/1" });
    expect(chapter.statusCode).toBe(200);
    expect(chapter.json()).toMatchObject({
      translation_id: "BSB",
      book_id: "GEN",
      chapter: 1,
      payload: { blocks: [{ verses: [{ number: 1, segments: [{ text: "In the beginning God created." }] }] }] },
    });

    const search = await app!.inject({ method: "GET", url: "/api/v1/search?q=beginning" });
    expect(search.statusCode).toBe(200);
    expect(search.json()).toMatchObject({
      type: "lexical",
      results: [{ documentId: "bible:BSB:GEN:1:1", sourceId: "bsb" }],
      next: null,
    });

    const reference = await app!.inject({ method: "GET", url: "/api/v1/search?q=Genesis%201%3A1" });
    expect(reference.statusCode).toBe(200);
    expect(reference.json()).toMatchObject({
      type: "passage",
    });
    expect(reference.json().results).toEqual(expect.arrayContaining([
      expect.objectContaining({ documentId: "bible:BSB:GEN:1:1" }),
    ]));
    const passagePage = await app!.inject({
      method: "GET",
      url: "/api/v1/search?q=Genesis%201%3A1&limit=1",
    });
    expect(passagePage.json().hasMore).toBe(true);
    const passageNext = await app!.inject({
      method: "GET",
      url: `/api/v1/search?q=Genesis%201%3A1&limit=1&after=${passagePage.json().next}`,
    });
    expect(passageNext.json().results).toHaveLength(1);

    const commentaries = await app!.inject({ method: "GET", url: "/api/v1/commentaries/GEN/1" });
    expect(commentaries.json()).toMatchObject({
      commentaries: [{ source_id: "henry", payload: { entries: [{ text: "God created all things." }] } }],
    });

    const introduction = await app!.inject({ method: "GET", url: "/api/v1/introductions/GEN" });
    expect(introduction.json()).toMatchObject({
      introductions: [{ body: "Introduction to Genesis." }],
    });

    const footnotes = await app!.inject({ method: "GET", url: "/api/v1/footnotes/BSB/GEN/1" });
    expect(footnotes.json()).toMatchObject({
      footnotes: [{ body: "A creation note.", caller: "a" }],
    });

    const references = await app!.inject({
      method: "GET",
      url: "/api/v1/cross-references/JHN/3?verse=16&limit=1",
    });
    expect(references.json()).toMatchObject({
      references: [{ target_book_id: "ROM", target_chapter: 5, target_verse: 8 }],
    });
    const referenceCursor = references.json().next as string;
    expect(referenceCursor).toBeTruthy();
    const nextReferences = await app!.inject({
      method: "GET",
      url: `/api/v1/cross-references/JHN/3?verse=16&limit=1&after=${referenceCursor}`,
    });
    expect(nextReferences.json()).toMatchObject({
      references: [{ target_book_id: "MAT", target_chapter: 1, target_verse: 1 }],
      next: null,
    });

    const notes = await app!.inject({ method: "GET", url: "/api/v1/cross-reference-notes/JHN/3" });
    expect(notes.json()).toMatchObject({
      notes: [{ body: "A note about God's love.", verse: 16 }],
    });

    const interlinear = await app!.inject({ method: "GET", url: "/api/v1/interlinear/JHN/1/1" });
    expect(interlinear.json()).toMatchObject({
      words: [
        { text: "λόγος", gloss: "word", strongs: ["G3056"] },
        { text: "λόγου", gloss: "of word", strongs: ["G3056"] },
      ],
    });

    const strongSearch = await app!.inject({ method: "GET", url: "/api/v1/search?q=G3056&limit=1" });
    expect(strongSearch.json()).toMatchObject({
      type: "strong-number",
      results: [{ code: "G3056", text: "λόγος", gloss: "word" }],
      hasMore: true,
    });
    const strongNext = await app!.inject({
      method: "GET",
      url: `/api/v1/search?q=G3056&limit=1&after=${strongSearch.json().next}`,
    });
    expect(strongNext.json()).toMatchObject({
      type: "strong-number",
      results: [{ code: "G3056", text: "λόγου", gloss: "of word" }],
      hasMore: false,
      next: null,
    });
  });
});
