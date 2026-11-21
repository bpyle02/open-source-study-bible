import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { importBibleArchive } from "./bible.js";
import { importCommentaryArchive } from "./commentary.js";
import { importCrossReferenceArchive } from "./crossReference.js";
import { importFootnoteArchive } from "./footnote.js";
import { importInterlinearArchive } from "./interlinear.js";
import { importSermonArchive } from "./sermon.js";
import { buildManifest } from "./manifest.js";
import type { SourceRecord } from "./sources.js";

export interface PublicSourceValidation {
  readonly sourceId: string;
  readonly path: string;
  readonly kind: SourceRecord["kind"];
  readonly status: "match" | "mismatch" | "exception";
  readonly importedCounts: Readonly<Record<string, number>>;
  readonly cacheCounts: Readonly<Record<string, number>> | null;
  readonly explanation: string | null;
}

export interface PublicValidationReport {
  readonly reportVersion: 1;
  readonly generatedAt: string;
  readonly sources: readonly PublicSourceValidation[];
  readonly summary: {
    readonly publicSources: number;
    readonly matches: number;
    readonly mismatches: number;
    readonly documentedExceptions: number;
    readonly status: "pass" | "pass-with-exceptions" | "fail";
  };
}

export async function buildPublicValidationReport(
  root: string,
  databasePath: string,
): Promise<PublicValidationReport> {
  const manifest = await buildManifest(root, { includeHashesAndSizes: false });
  const sources = manifest.sources.filter((source) => source.releaseScope === "public" && !source.private);
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const results: PublicSourceValidation[] = [];
    for (const source of sources) {
      try {
        results.push(validateSource(root, source, database));
      } catch (error) {
        results.push({
          sourceId: source.id,
          path: source.path,
          kind: source.kind,
          status: "mismatch",
          importedCounts: {},
          cacheCounts: null,
          explanation: `Importer validation failed: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }

    const matches = results.filter((result) => result.status === "match").length;
    const mismatches = results.filter((result) => result.status === "mismatch").length;
    const documentedExceptions = results.filter((result) => result.status === "exception").length;
    return {
      reportVersion: 1,
      generatedAt: new Date().toISOString(),
      sources: results,
      summary: {
        publicSources: results.length,
        matches,
        mismatches,
        documentedExceptions,
        status: mismatches > 0 ? "fail" : documentedExceptions > 0 ? "pass-with-exceptions" : "pass",
      },
    };
  } finally {
    database.close();
  }
}

function validateSource(root: string, source: SourceRecord, database: DatabaseSync): PublicSourceValidation {
  const absolutePath = path.join(root, source.path);
  if (source.kind === "bible") {
    const translation = importBibleArchive(absolutePath);
    const importedCounts = {
      books: translation.books.length,
      chapters: translation.chapters.length,
      verses: translation.chapters.reduce(
        (total, chapter) => total + chapter.blocks.reduce((blockTotal, block) => blockTotal + (block.verses?.length ?? 0), 0),
        0,
      ),
    };
    const translationId = translation.translationId.toUpperCase();
    const dbBooks = countIfTableExists(database, "bible_books", "SELECT COUNT(*) AS count FROM bible_books WHERE translation_id = ?", translationId);
    const dbChapters = countIfTableExists(database, "bible_chapters", "SELECT COUNT(*) AS count FROM bible_chapters WHERE translation_id = ?", translationId);
    if (dbBooks === null || dbChapters === null || dbBooks === 0) {
      return exception(source, importedCounts, "The legacy SQLite cache has no rows for this translation.");
    }
    return compareCounts(source, importedCounts, { books: dbBooks, chapters: dbChapters });
  }

  if (source.kind === "commentary") {
    const commentary = importCommentaryArchive(absolutePath, source.id);
    const importedCounts = {
      books: commentary.books.length,
      chapters: commentary.chapters.length,
      entries: commentary.chapters.reduce((total, chapter) => total + chapter.entries.length, 0),
    };
    const commentaryId = `${source.id}.json.gz`;
    const present = countIfTableExists(
      database,
      "commentaries",
      "SELECT COUNT(*) AS count FROM commentaries WHERE commentary_id = ?",
      commentaryId,
    );
    if (present === null || present === 0) {
      return exception(source, importedCounts, "The legacy SQLite cache does not contain this allowlisted commentary archive.");
    }
    const dbBooks = count(database, `SELECT COUNT(*) AS count FROM commentary_books WHERE commentary_id = ?`, commentaryId);
    const dbChapters = count(database, `SELECT COUNT(*) AS count FROM commentary_chapters WHERE commentary_id = ?`, commentaryId);
    return compareCounts(source, importedCounts, { books: dbBooks, chapters: dbChapters });
  }

  if (source.kind === "cross-reference") {
    const archive = importCrossReferenceArchive(absolutePath);
    const importedCounts = { references: archive.references.length, notes: archive.notes.length };
    const dbReferences = countIfTableExists(
      database,
      "cross_references",
      "SELECT COUNT(*) AS count FROM cross_references WHERE source_name = ?",
      archive.id,
    );
    if (dbReferences === null || dbReferences === 0) {
      return exception(source, importedCounts, "The legacy SQLite cache does not contain this cross-reference source.");
    }
    const dbNotes = count(database, "SELECT COUNT(*) AS count FROM cross_reference_notes WHERE source_name = ?", archive.id);
    return compareCounts(source, importedCounts, { references: dbReferences, notes: dbNotes });
  }

  if (source.kind === "footnote") {
    const archive = importFootnoteArchive(absolutePath);
    return exception(
      source,
      { footnotes: archive.footnotes.length },
      "The legacy SQLite cache has no standalone footnote table; this source is validated by successful normalization.",
    );
  }

  if (source.kind === "interlinear") {
    const archive = importInterlinearArchive(absolutePath);
    return exception(
      source,
      { verses: archive.verses.length, words: archive.wordCount },
      "The legacy SQLite cache does not store interlinear data; this source is validated by successful normalization.",
    );
  }

  if (source.kind === "sermon") {
    const archive = importSermonArchive(absolutePath, source.id);
    return exception(
      source,
      {
        sermons: archive.sermons.length,
        references: archive.sermons.reduce((total, sermon) => total + sermon.references.length, 0),
      },
      "No sermon source is currently on the public allowlist; this path is reserved for a future approved source.",
    );
  }

  return exception(source, {}, "No public-source validator is registered for this source kind.");
}

function compareCounts(
  source: SourceRecord,
  importedCounts: Readonly<Record<string, number>>,
  cacheCounts: Readonly<Record<string, number>>,
): PublicSourceValidation {
  const mismatches = Object.keys(cacheCounts).filter((key) => importedCounts[key] !== cacheCounts[key]);
  return {
    sourceId: source.id,
    path: source.path,
    kind: source.kind,
    status: mismatches.length === 0 ? "match" : "mismatch",
    importedCounts,
    cacheCounts,
    explanation: mismatches.length === 0
      ? null
      : `Count differences in: ${mismatches.join(", ")}.`,
  };
}

function exception(
  source: SourceRecord,
  importedCounts: Readonly<Record<string, number>>,
  explanation: string,
): PublicSourceValidation {
  return {
    sourceId: source.id,
    path: source.path,
    kind: source.kind,
    status: "exception",
    importedCounts,
    cacheCounts: null,
    explanation,
  };
}

function count(database: DatabaseSync, sql: string, ...parameters: string[]): number {
  const row = database.prepare(sql).get(...parameters) as { readonly count: number } | undefined;
  return row?.count ?? 0;
}

function countIfTableExists(
  database: DatabaseSync,
  table: string,
  sql: string,
  ...parameters: string[]
): number | null {
  const exists = database
    .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table);
  if (!exists) return null;
  const result = database.prepare(sql).get(...parameters) as { readonly count: number } | undefined;
  return result?.count ?? 0;
}
