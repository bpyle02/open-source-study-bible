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
  readonly footnotes?: NormalizedFootnotes;
}

interface NormalizedHeadings {
  readonly entries: readonly {
    readonly bookId: string;
    readonly chapter: number;
    readonly verse: number;
    readonly title: string;
  }[];
}

interface NormalizedLexicon {
  readonly id: string;
  readonly title: string;
  readonly abbreviation: string;
  readonly entries: readonly { readonly topic: string; readonly definition: string }[];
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

export interface BundleImportOptions {
  readonly allowLocalSources?: boolean;
}

export interface BundleImportResult {
  readonly bundleId: string;
  readonly distribution: "public" | "local";
  /** Sources that are in the library after this import. */
  readonly importedSources: number;
  /** New or changed sources written by this import. */
  readonly changedSources: number;
  /** Sources deleted because the bundle no longer contains them. */
  readonly removedSources: number;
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
  return importBundleToPostgres(pool, bundleDirectory);
}

export async function importBundleToPostgres(
  pool: Pool,
  bundleDirectory: string,
  options: BundleImportOptions = {},
): Promise<BundleImportResult> {
  const manifest = await verifyBundle(bundleDirectory);
  const distribution = manifest.distribution ?? "public";
  if (distribution === "local" && options.allowLocalSources !== true) {
    throw new Error(
      `${manifest.bundleId} is a local-only bundle. Run \`npm run api:import-local-bundle\` ` +
      "or pass --allow-local if you intend to load non-public sources.",
    );
  }
  const sources: BundleSource[] = [...manifest.sources];
  for (const source of sources) {
    if (distribution === "public" && source.releaseScope !== "public") {
      throw new Error(`Refusing to import non-public source ${source.id} into a public bundle.`);
    }
    if (source.releaseScope === "private" || source.kind === "markup" || source.kind === "user-content") {
      throw new Error(`Refusing to import private source ${source.id}.`);
    }
  }
  const sourceIds = new Set(sources.map((source) => source.id));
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
    if (schemaVersion.rows[0]?.version !== 3) {
      throw new Error(`Unsupported PostgreSQL schema migration version: ${schemaVersion.rows[0]?.version ?? "missing"}`);
    }

    // Incremental import: compare each source's normalized content hash with
    // what is already stored and only replace what actually changed.
    const existingRows = await connection.query<{ id: string; kind: string; content_sha256: string | null }>(
      "SELECT id, kind, content_sha256 FROM library_source",
    );
    const existing = new Map(existingRows.rows.map((row) => [row.id, row]));
    const changed = sources.filter((source) => existing.get(source.id)?.content_sha256 !== source.contentSha256);
    const removed = [...existing.keys()].filter((id) => !sourceIds.has(id));
    const interlinearTouched =
      changed.some((source) => source.kind === "interlinear") ||
      removed.some((id) => existing.get(id)?.kind === "interlinear");
    const changedIds = new Set(changed.map((source) => source.id));

    let searchDocuments = 0;
    let bibleChapters = 0;
    let commentaryChapters = 0;
    let interlinearWords = 0;
    let crossReferences = 0;

    if (changed.length > 0 || removed.length > 0) {
      const toDelete = [...removed, ...changedIds];
      // bible_translation has no cascade from library_source, so delete it
      // first (its books and chapters cascade). Search documents, cross
      // references, and interlinear rows have no foreign key either.
      await connection.query("DELETE FROM bible_translation WHERE source_id = ANY($1::text[])", [toDelete]);
      await connection.query("DELETE FROM search_document WHERE source_id = ANY($1::text[])", [toDelete]);
      await connection.query("DELETE FROM cross_references WHERE source_id = ANY($1::text[])", [toDelete]);
      await connection.query("DELETE FROM library_source WHERE id = ANY($1::text[])", [toDelete]);
      if (interlinearTouched) await connection.query("DELETE FROM interlinear_word");

      for (const source of changed) {
        await insertRows(connection, "library_source", [
          "id", "kind", "title", "author", "source_version", "content_sha256",
          "compressed_bytes", "expanded_bytes", "license_status",
          "release_scope", "provenance", "license_url", "attribution",
        ], [[
          source.id,
          source.kind,
          source.id,
          null,
          source.sourceSha256,
          source.contentSha256,
          source.compressedBytes,
          source.expandedBytes,
          source.licenseStatus,
          source.releaseScope,
          source.provenance,
          source.licenseUrl,
          source.attribution,
        ]]);
      }

      for (const source of changed) {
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
        if (commentary.footnotes) await insertFootnotes(connection, source.id, commentary.footnotes);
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
        await insertFootnotes(connection, source.id, raw as NormalizedFootnotes);
      } else if (source.kind === "lexicon") {
        const lexicon = raw as NormalizedLexicon;
        await connection.query(
          "UPDATE library_source SET title = $2, author = $3 WHERE id = $1",
          [source.id, lexicon.title, lexicon.abbreviation],
        );
        await insertRows(
          connection,
          "lexicon_entry",
          ["source_id", "code", "definition"],
          lexicon.entries.map((entry) => [source.id, entry.topic, entry.definition]),
        );
      } else if (source.kind === "headings") {
        const headings = raw as NormalizedHeadings;
        await insertRows(
          connection,
          "section_heading",
          ["source_id", "book_id", "chapter", "verse", "title"],
          headings.entries.map((entry) => [source.id, entry.bookId, entry.chapter, entry.verse, entry.title]),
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
      try {
        const ids = [...changedIds];
        const placeholders = ids.map(() => "?").join(", ");
        const countIn = (table: string) =>
          ids.length === 0
            ? 0
            : Number((index.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE source_id IN (${placeholders})`)
              .get(...ids) as { count: number }).count);
        searchDocuments = countIn("search_document");
        crossReferences = countIn("cross_references");
        if (interlinearTouched) {
          interlinearWords = (index.prepare("SELECT COUNT(*) AS count FROM interlinear_word").get() as { count: number }).count;
        }

        await copySearchDocuments(connection, index, sourceIds, changedIds);
        await copySearchPassages(connection, index, changedIds);
        await copyCrossReferences(connection, index, sourceIds, changedIds);
        if (interlinearTouched) await copyInterlinear(connection, index);
      } finally {
        index.close();
      }
    }

    await connection.query(
      `INSERT INTO library_release (bundle_id, bundle_schema_version, distribution, source_count)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (bundle_id) DO UPDATE
         SET distribution = EXCLUDED.distribution, source_count = EXCLUDED.source_count`,
      [manifest.bundleId, manifest.bundleSchemaVersion, distribution, sources.length],
    );
    await connection.query(
      `INSERT INTO active_library (singleton, bundle_id, bundle_schema_version, activated_at)
       VALUES (TRUE, $1, $2, now())
       ON CONFLICT (singleton) DO UPDATE
         SET bundle_id = EXCLUDED.bundle_id,
             bundle_schema_version = EXCLUDED.bundle_schema_version,
             activated_at = EXCLUDED.activated_at`,
      [manifest.bundleId, manifest.bundleSchemaVersion],
    );
    await connection.query("COMMIT");
    result = {
      bundleId: manifest.bundleId,
      distribution,
      importedSources: sources.length,
      changedSources: changed.length,
      removedSources: removed.length,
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

async function insertFootnotes(
  connection: PoolClient,
  sourceId: string,
  archive: NormalizedFootnotes,
): Promise<void> {
  await insertRows(
    connection,
    "footnote",
    [
      "id", "source_id", "translation_id", "book_id", "chapter",
      "note_id", "caller", "body", "reference_chapter", "reference_verse",
    ],
    archive.footnotes.map((note) => [
      note.id,
      sourceId,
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
}

async function copySearchDocuments(
  connection: PoolClient,
  database: DatabaseSync,
  sourceIds: ReadonlySet<string>,
  filterIds?: ReadonlySet<string>,
): Promise<void> {
  const ids = filterIds ? [...filterIds] : [];
  if (filterIds && ids.length === 0) return;
  const filter = filterIds ? ` WHERE source_id IN (${ids.map(() => "?").join(", ")})` : "";
  const statement = database.prepare(
    `SELECT id, kind, source_id, owner_id, title, body, language, content_hash, source_version
     FROM search_document${filter} ORDER BY id`,
  );
  await forEachBatch(statement.iterate(...ids) as Iterable<{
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

async function copySearchPassages(
  connection: PoolClient,
  database: DatabaseSync,
  filterIds?: ReadonlySet<string>,
): Promise<void> {
  const ids = filterIds ? [...filterIds] : [];
  if (filterIds && ids.length === 0) return;
  const filter = filterIds
    ? ` WHERE p.document_id IN (
          SELECT id FROM search_document WHERE source_id IN (${ids.map(() => "?").join(", ")})
        )`
    : "";
  const statement = database.prepare(
    `SELECT p.document_id, p.book_id, p.start_chapter, p.start_verse, p.end_chapter, p.end_verse
     FROM search_document_passage AS p${filter}
     ORDER BY p.document_id, p.book_id, p.start_chapter, p.start_verse`,
  );
  await forEachBatch(statement.iterate(...ids) as Iterable<Record<string, string | number>>, 500, async (rows) => {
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
  filterIds?: ReadonlySet<string>,
): Promise<void> {
  const ids = filterIds ? [...filterIds] : [];
  if (filterIds && ids.length === 0) return;
  const filter = filterIds ? ` WHERE source_id IN (${ids.map(() => "?").join(", ")})` : "";
  const statement = database.prepare(
    `SELECT id, source_id, source_book_id, source_chapter, source_verse,
            target_book_id, target_chapter, target_verse,
            target_end_book_id, target_end_chapter, target_end_verse,
            target_label, votes
     FROM cross_references${filter} ORDER BY id`,
  );
  await forEachBatch(statement.iterate(...ids) as Iterable<Record<string, string | number | null>>, 500, async (rows) => {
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
  // PostgreSQL accepts at most 65,535 bind parameters per statement. Large
  // sources (the NET notes add ~8k footnotes) must be inserted in batches.
  const rowsPerBatch = Math.max(1, Math.floor(60_000 / columns.length));
  for (let start = 0; start < rows.length; start += rowsPerBatch) {
    const values: unknown[] = [];
    const tuples = rows.slice(start, start + rowsPerBatch).map((row) => {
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
}

function safeBundlePath(bundleDirectory: string, relativePath: string): string {
  const absolute = path.resolve(bundleDirectory, ...relativePath.split("/"));
  const root = path.resolve(bundleDirectory);
  if (!absolute.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Bundle path escapes its root: ${relativePath}`);
  }
  return absolute;
}
