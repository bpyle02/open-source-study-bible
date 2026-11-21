import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Pool, PoolClient } from "pg";
import { verifyBundle, type BundleSource } from "@ossb/content-pipeline";

interface NormalizedBible {
  readonly translationId: string;
  readonly books: readonly { readonly id: string; readonly name: string }[];
  readonly chapters: readonly {
    readonly bookId: string;
    readonly bookName: string;
    readonly chapter: number;
    readonly heading: string;
    readonly blocks: readonly unknown[];
  }[];
}

interface NormalizedCommentary {
  readonly title: string;
  readonly author: string;
  readonly dateWritten: string;
  readonly chapters: readonly { readonly bookId: string; readonly chapter: number; readonly entries: readonly unknown[] }[];
  readonly bookIntroductions: readonly { readonly bookId: string; readonly text: string }[];
}

interface NormalizedCrossReferences {
  readonly label: string;
}

interface NormalizedFootnotes {
  readonly translationId: string;
  readonly footnotes: readonly {
    readonly id: string;
    readonly translationId: string;
    readonly bookId: string;
    readonly chapter: number;
    readonly noteId: number | null;
    readonly caller: string;
    readonly text: string;
    readonly reference: { readonly chapter: number; readonly verse: number } | null;
  }[];
}

interface NormalizedSermons {
  readonly title: string;
  readonly author: string;
  readonly sermons: readonly {
    readonly id: string;
    readonly title: string;
    readonly author: string;
    readonly dateWritten: string;
    readonly text: string;
    readonly references: readonly { readonly bookId: string | null; readonly chapter: number; readonly verse: number }[];
  }[];
}

export interface BundleImportResult {
  readonly bundleId: string;
  readonly importedSources: number;
  readonly searchDocuments: number;
  readonly bibleChapters: number;
  readonly commentaryChapters: number;
  readonly interlinearWords: number;
  readonly crossReferences: number;
}

export async function importPublicBundleToPostgres(
  pool: Pool,
  bundleDirectory: string,
): Promise<BundleImportResult> {
  const manifest = await verifyBundle(bundleDirectory);
  const sourceIds = new Set(manifest.sources.map((source) => source.id));
  const connection = await pool.connect();
  const schemaPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../search/dist/schema.postgres.sql",
  );
  let result: BundleImportResult;
  try {
    await connection.query("BEGIN");
    await connection.query(readFileSync(schemaPath, "utf8"));
    const schemaVersion = await connection.query<{ version: number }>(
      "SELECT MAX(version) AS version FROM schema_migrations",
    );
    if (schemaVersion.rows[0]?.version !== 1) {
      throw new Error(`Unsupported PostgreSQL schema migration version: ${schemaVersion.rows[0]?.version ?? "missing"}`);
    }
    await connection.query(
      `TRUNCATE TABLE
        active_library, library_release, library_source,
        bible_chapter, bible_book, bible_translation,
        commentary_chapter, book_introduction, footnote,
        sermon_passage, sermon, search_document, cross_references,
        interlinear_word
       CASCADE`,
    );

    const sources: BundleSource[] = [...manifest.sources];
    for (const source of sources) {
      if (source.releaseScope !== "public") {
        throw new Error(`Refusing to import non-public source ${source.id}.`);
      }
      await insertRows(connection, "library_source", [
        "id", "kind", "title", "author", "source_version",
        "compressed_bytes", "expanded_bytes", "license_status",
        "release_scope", "provenance", "license_url", "attribution",
      ], [[
        source.id,
        source.kind,
        source.id,
        null,
        source.sourceSha256,
        source.compressedBytes,
        source.expandedBytes,
        source.licenseStatus,
        source.releaseScope,
        source.provenance,
        source.licenseUrl,
        source.attribution,
      ]]);
    }

    let bibleChapters = 0;
    let commentaryChapters = 0;
    for (const source of sources) {
      const absolutePath = safeBundlePath(bundleDirectory, source.path);
      const raw = JSON.parse(await readFile(absolutePath, "utf8")) as unknown;
      if (source.kind === "bible") {
        const bible = raw as NormalizedBible;
        await connection.query(
          `UPDATE library_source SET title = $2 WHERE id = $1`,
          [source.id, bible.translationId],
        );
        await insertRows(connection, "bible_translation", ["translation_id", "title", "source_id"], [[
          bible.translationId,
          bible.translationId,
          source.id,
        ]]);
        await insertRows(
          connection,
          "bible_book",
          ["translation_id", "book_id", "name", "order_index"],
          bible.books.map((book, index) => [bible.translationId, book.id, book.name, index + 1]),
        );
        await insertRows(
          connection,
          "bible_chapter",
          ["translation_id", "book_id", "chapter", "title", "payload"],
          bible.chapters.map((chapter) => [
            bible.translationId,
            chapter.bookId,
            chapter.chapter,
            chapter.heading,
            JSON.stringify(chapter),
          ]),
        );
        bibleChapters += bible.chapters.length;
      } else if (source.kind === "commentary") {
        const commentary = raw as NormalizedCommentary;
        await connection.query(
          `UPDATE library_source SET title = $2, author = $3 WHERE id = $1`,
          [source.id, commentary.title, commentary.author],
        );
        await insertRows(
          connection,
          "commentary_chapter",
          ["source_id", "book_id", "chapter", "payload"],
          commentary.chapters.map((chapter) => [
            source.id,
            chapter.bookId,
            chapter.chapter,
            JSON.stringify(chapter),
          ]),
        );
        await insertRows(
          connection,
          "book_introduction",
          ["source_id", "book_id", "body"],
          commentary.bookIntroductions.map((introduction) => [
            source.id,
            introduction.bookId,
            introduction.text,
          ]),
        );
        commentaryChapters += commentary.chapters.length;
      } else if (source.kind === "cross-reference") {
        const references = raw as NormalizedCrossReferences;
        await connection.query(
          "UPDATE library_source SET title = $2 WHERE id = $1",
          [source.id, references.label],
        );
      } else if (source.kind === "interlinear") {
        const archive = raw as { readonly datasetId: string };
        await connection.query(
          "UPDATE library_source SET title = $2 WHERE id = $1",
          [source.id, archive.datasetId],
        );
      } else if (source.kind === "footnote") {
        const archive = raw as NormalizedFootnotes;
        await insertRows(
          connection,
          "footnote",
          [
            "id", "source_id", "translation_id", "book_id", "chapter",
            "note_id", "caller", "body", "reference_chapter", "reference_verse",
          ],
          archive.footnotes.map((note) => [
            note.id,
            source.id,
            note.translationId,
            note.bookId,
            note.chapter,
            note.noteId,
            note.caller,
            note.text,
            note.reference?.chapter ?? null,
            note.reference?.verse ?? null,
          ]),
        );
      } else if (source.kind === "sermon") {
        const archive = raw as NormalizedSermons;
        await connection.query(
          "UPDATE library_source SET title = $2, author = $3 WHERE id = $1",
          [source.id, archive.title, archive.author],
        );
        for (const sermon of archive.sermons) {
          await connection.query(
            `INSERT INTO sermon (id, source_id, title, author, date_written, body)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [sermon.id, source.id, sermon.title, sermon.author, sermon.dateWritten, sermon.text],
          );
          await insertRows(
            connection,
            "sermon_passage",
            ["sermon_id", "book_id", "chapter", "verse"],
            sermon.references
              .filter((reference) => reference.bookId !== null)
              .map((reference) => [sermon.id, reference.bookId!, reference.chapter, reference.verse]),
          );
        }
      }
    }

    const index = new DatabaseSync(path.join(bundleDirectory, "library.sqlite"), { readOnly: true });
    let searchDocuments = 0;
    let crossReferences = 0;
    let interlinearWords = 0;
    try {
      searchDocuments = (index.prepare("SELECT COUNT(*) AS count FROM search_document").get() as { count: number }).count;
      crossReferences = (index.prepare("SELECT COUNT(*) AS count FROM cross_references").get() as { count: number }).count;
      interlinearWords = (index.prepare("SELECT COUNT(*) AS count FROM interlinear_word").get() as { count: number }).count;

      await copySearchDocuments(connection, index, sourceIds);
      await copySearchPassages(connection, index);
      await copyCrossReferences(connection, index, sourceIds);
      await copyInterlinear(connection, index);
    } finally {
      index.close();
    }

    await connection.query(
      `INSERT INTO library_release (bundle_id, bundle_schema_version, source_count)
       VALUES ($1, $2, $3)`,
      [manifest.bundleId, manifest.bundleSchemaVersion, sources.length],
    );
    await connection.query(
      `INSERT INTO active_library (singleton, bundle_id, bundle_schema_version, activated_at)
       VALUES (TRUE, $1, $2, now())`,
      [manifest.bundleId, manifest.bundleSchemaVersion],
    );
    await connection.query("COMMIT");
    result = {
      bundleId: manifest.bundleId,
      importedSources: sources.length,
      searchDocuments,
      bibleChapters,
      commentaryChapters,
      interlinearWords,
      crossReferences,
    };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
  return result;
}

async function copySearchDocuments(
  connection: PoolClient,
  database: DatabaseSync,
  sourceIds: ReadonlySet<string>,
): Promise<void> {
  const statement = database.prepare(
    `SELECT id, kind, source_id, owner_id, title, body, language, content_hash, source_version
     FROM search_document ORDER BY id`,
  );
  await forEachBatch(statement.iterate() as Iterable<{
    id: string;
    kind: string;
    source_id: string | null;
    owner_id: string | null;
    title: string | null;
    body: string;
    language: string;
    content_hash: string;
    source_version: string;
  }>, 150, async (rows) => {
    for (const row of rows) {
      if (row.owner_id !== null || row.kind === "user-content") {
        throw new Error("Public bundle search index contains private user content.");
      }
      if (row.source_id !== null && !sourceIds.has(row.source_id)) {
        throw new Error(`Search document points at an unmanifested source: ${row.source_id}`);
      }
    }
    await insertRows(
      connection,
      "search_document",
      ["id", "kind", "source_id", "owner_id", "title", "body", "language", "content_hash", "source_version"],
      rows.map((row) => [
        row.id, row.kind, row.source_id, row.owner_id, row.title, row.body,
        row.language, row.content_hash, row.source_version,
      ]),
    );
  });
}

async function copySearchPassages(connection: PoolClient, database: DatabaseSync): Promise<void> {
  const statement = database.prepare(
    `SELECT document_id, book_id, start_chapter, start_verse, end_chapter, end_verse
     FROM search_document_passage ORDER BY document_id, book_id, start_chapter, start_verse`,
  );
  await forEachBatch(statement.iterate() as Iterable<Record<string, string | number>>, 500, async (rows) => {
    await insertRows(
      connection,
      "search_document_passage",
      ["document_id", "book_id", "start_chapter", "start_verse", "end_chapter", "end_verse"],
      rows.map((row) => [
        row.document_id, row.book_id, row.start_chapter, row.start_verse,
        row.end_chapter, row.end_verse,
      ]),
    );
  });
}

async function copyCrossReferences(
  connection: PoolClient,
  database: DatabaseSync,
  sourceIds: ReadonlySet<string>,
): Promise<void> {
  const statement = database.prepare(
    `SELECT id, source_id, source_book_id, source_chapter, source_verse,
            target_book_id, target_chapter, target_verse,
            target_end_book_id, target_end_chapter, target_end_verse,
            target_label, votes
     FROM cross_references ORDER BY id`,
  );
  await forEachBatch(statement.iterate() as Iterable<Record<string, string | number | null>>, 500, async (rows) => {
    for (const row of rows) {
      if (!sourceIds.has(String(row.source_id))) {
        throw new Error(`Cross-reference points at an unmanifested source: ${row.source_id}`);
      }
    }
    await insertRows(
      connection,
      "cross_references",
      [
        "id", "source_id", "source_book_id", "source_chapter", "source_verse",
        "target_book_id", "target_chapter", "target_verse", "target_end_book_id",
        "target_end_chapter", "target_end_verse", "target_label", "votes",
      ],
      rows.map((row) => [
        row.id, row.source_id, row.source_book_id, row.source_chapter, row.source_verse,
        row.target_book_id, row.target_chapter, row.target_verse, row.target_end_book_id,
        row.target_end_chapter, row.target_end_verse, row.target_label, row.votes,
      ]),
    );
  });
}

async function copyInterlinear(connection: PoolClient, database: DatabaseSync): Promise<void> {
  const wordStatement = database.prepare(
    `SELECT dataset_id, book_id, chapter, verse, position, language, text,
            transliteration, parsing, parsing_full, gloss
     FROM interlinear_word ORDER BY dataset_id, book_id, chapter, verse, position`,
  );
  await forEachBatch(wordStatement.iterate() as Iterable<Record<string, string | number | null>>, 500, async (rows) => {
    await insertRows(
      connection,
      "interlinear_word",
      [
        "dataset_id", "book_id", "chapter", "verse", "position", "language",
        "text", "transliteration", "parsing", "parsing_full", "gloss",
      ],
      rows.map((row) => [
        row.dataset_id, row.book_id, row.chapter, row.verse, row.position,
        row.language, row.text, row.transliteration, row.parsing, row.parsing_full, row.gloss,
      ]),
    );
  });
  const strongStatement = database.prepare(
    `SELECT dataset_id, book_id, chapter, verse, position, code
     FROM interlinear_word_strong ORDER BY dataset_id, book_id, chapter, verse, position, code`,
  );
  await forEachBatch(strongStatement.iterate() as Iterable<Record<string, string | number>>, 1000, async (rows) => {
    await insertRows(
      connection,
      "interlinear_word_strong",
      ["dataset_id", "book_id", "chapter", "verse", "position", "code"],
      rows.map((row) => [
        row.dataset_id, row.book_id, row.chapter, row.verse, row.position, row.code,
      ]),
    );
  });
}

async function forEachBatch<Row>(
  source: Iterable<Row>,
  size: number,
  callback: (rows: readonly Row[]) => Promise<void>,
): Promise<void> {
  let batch: Row[] = [];
  for (const row of source) {
    batch.push(row);
    if (batch.length >= size) {
      await callback(batch);
      batch = [];
    }
  }
  if (batch.length > 0) await callback(batch);
}

async function insertRows(
  client: PoolClient,
  table: string,
  columns: readonly string[],
  rows: readonly (readonly unknown[])[],
): Promise<void> {
  if (rows.length === 0) return;
  const values: unknown[] = [];
  const tuples = rows.map((row) => {
    if (row.length !== columns.length) throw new Error(`Wrong row shape for PostgreSQL table ${table}.`);
    const placeholders = row.map((value) => {
      values.push(value);
      return `$${values.length}`;
    });
    return `(${placeholders.join(", ")})`;
  });
  await client.query(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${tuples.join(", ")}`,
    values,
  );
}

function safeBundlePath(bundleDirectory: string, relativePath: string): string {
  const absolute = path.resolve(bundleDirectory, ...relativePath.split("/"));
  const root = path.resolve(bundleDirectory);
  if (!absolute.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Bundle path escapes its root: ${relativePath}`);
  }
  return absolute;
}
