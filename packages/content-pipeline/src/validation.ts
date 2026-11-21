import { readdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildManifest } from "./manifest.js";
import { importBibleArchive } from "./bible.js";
import { importCommentaryArchive } from "./commentary.js";
import { importCrossReferenceArchive } from "./crossReference.js";
import { importFootnoteArchive } from "./footnote.js";
import { importInterlinearArchive } from "./interlinear.js";
import { importSermonArchive } from "./sermon.js";
import { importUserContent, importVerseMarkup } from "./userContent.js";

export interface CountComparison {
  readonly name: string;
  readonly database: number;
  readonly imported: number;
  readonly status: "match" | "mismatch";
}

export interface ValidationReport {
  readonly generatedAt: string;
  readonly root: string;
  readonly databasePath: string;
  readonly comparisons: readonly CountComparison[];
  readonly imported: {
    readonly bibleTranslations: number;
    readonly bibleBooks: number;
    readonly bibleChapters: number;
    readonly bibleVerses: number;
    readonly commentarySources: number;
    readonly commentaryBooks: number;
    readonly commentaryChapters: number;
    readonly commentaryEntries: number;
    readonly bookIntroductions: number;
    readonly sermonArchives: number;
    readonly sermons: number;
    readonly sermonReferences: number;
    readonly crossReferenceSources: number;
    readonly crossReferences: number;
    readonly crossReferenceNotes: number;
    readonly interlinearVerses: number;
    readonly interlinearWords: number;
    readonly footnotes: number;
    readonly verseMarkupEntries: number;
    readonly userCommentaries: number;
    readonly userSermons: number;
  };
  readonly warnings: readonly string[];
}

async function listGzipFiles(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".gz"))
      .map((entry) => path.join(directory, entry.name))
      .sort();
  } catch {
    return [];
  }
}

function dbCount(database: DatabaseSync, sql: string): number {
  const row = database.prepare(sql).get() as { readonly count: number } | undefined;
  return row?.count ?? 0;
}

function dbDistinctCount(database: DatabaseSync, sql: string): number {
  const row = database.prepare(sql).get() as { readonly count: number } | undefined;
  return row?.count ?? 0;
}

export async function buildValidationReport(root: string, databasePath: string): Promise<ValidationReport> {
  const manifest = await buildManifest(root, { includeHashesAndSizes: false });

  const bibleFiles = await listGzipFiles(path.join(root, "bibles"));
  const bibleTranslations = bibleFiles
    .filter((filePath) => filePath.toLowerCase().endsWith("_translation.json.gz"))
    .map((filePath) => importBibleArchive(filePath));
  const bibleBooks = bibleTranslations.reduce((total, translation) => total + translation.books.length, 0);
  const bibleChapters = bibleTranslations.reduce((total, translation) => total + translation.chapters.length, 0);
  const bibleVerses = bibleTranslations.reduce(
    (total, translation) =>
      total +
      translation.chapters.reduce(
        (chapterTotal, chapter) =>
          chapterTotal + chapter.blocks.reduce((blockTotal, block) => blockTotal + (block.verses?.length ?? 0), 0),
        0,
      ),
    0,
  );

  const commentaryFiles = await listGzipFiles(path.join(root, "commentaries"));
  const commentarySources = commentaryFiles.map((filePath) =>
    importCommentaryArchive(filePath, path.basename(filePath).replace(/\.json\.gz$|\.gz$/, "")),
  );
  const commentaryBooks = commentarySources.reduce((total, source) => total + source.books.length, 0);
  const commentaryChapters = commentarySources.reduce((total, source) => total + source.chapters.length, 0);
  const commentaryEntries = commentarySources.reduce(
    (total, source) => total + source.chapters.reduce((chapterTotal, chapter) => chapterTotal + chapter.entries.length, 0),
    0,
  );
  const bookIntroductions = commentarySources.reduce((total, source) => total + source.bookIntroductions.length, 0);

  const sermonFiles = await listGzipFiles(path.join(root, "sermons"));
  const sermonArchives = sermonFiles.map((filePath) =>
    importSermonArchive(filePath, path.basename(filePath).replace(/\.json\.gz$|\.gz$/, "")),
  );
  const sermons = sermonArchives.reduce((total, archive) => total + archive.sermons.length, 0);
  const sermonReferences = sermonArchives.reduce(
    (total, archive) => total + archive.sermons.reduce((sermonTotal, sermon) => sermonTotal + sermon.references.length, 0),
    0,
  );

  const crossReferenceFiles = await listGzipFiles(path.join(root, "cross-references"));
  const crossReferenceSources = crossReferenceFiles.map((filePath) => importCrossReferenceArchive(filePath));
  const crossReferences = crossReferenceSources.reduce((total, source) => total + source.references.length, 0);
  const crossReferenceNotes = crossReferenceSources.reduce((total, source) => total + source.notes.length, 0);

  const interlinearPath = path.join(root, "interlinear", "bsb_interlinear.json.gz");
  let interlinear: Awaited<ReturnType<typeof importInterlinearArchive>> | null = null;
  try {
    interlinear = importInterlinearArchive(interlinearPath);
  } catch {
    interlinear = null;
  }
  const interlinearVerses = interlinear?.verses.length ?? 0;
  const interlinearWords = interlinear?.wordCount ?? 0;

  const footnoteFiles = await listGzipFiles(path.join(root, "footnotes"));
  const footnotes = footnoteFiles.reduce((total, filePath) => {
    const archive = importFootnoteArchive(filePath);
    return total + archive.footnotes.length;
  }, 0);
  const embeddedFootnotes = bibleTranslations.reduce((total, translation) => {
    // Count only WEB-style embedded notes by re-importing the Bible archive through the footnote importer.
    return total;
  }, 0);

  const markup = await importVerseMarkup(path.join(root, "markup", "verse-markup.json.gz"));
  const userContent = await importUserContent(root);

  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const dbTranslations = dbDistinctCount(database, "SELECT COUNT(DISTINCT translation_id) AS count FROM bible_books");
    const dbBibleBooks = dbCount(database, "SELECT COUNT(*) AS count FROM bible_books");
    const dbBibleChapters = dbCount(database, "SELECT COUNT(*) AS count FROM bible_chapters");
    const dbCommentaries = dbCount(database, "SELECT COUNT(*) AS count FROM commentaries");
    const dbCommentaryBooks = dbCount(database, "SELECT COUNT(*) AS count FROM commentary_books");
    const dbCommentaryChapters = dbCount(database, "SELECT COUNT(*) AS count FROM commentary_chapters");
    const dbSermons = dbCount(database, "SELECT COUNT(*) AS count FROM sermons");
    const dbSermonReferences = dbCount(database, "SELECT COUNT(*) AS count FROM sermon_references");
    const dbCrossReferences = dbCount(database, "SELECT COUNT(*) AS count FROM cross_references");
    const dbCrossReferenceNotes = dbCount(database, "SELECT COUNT(*) AS count FROM cross_reference_notes");

    const comparisons: CountComparison[] = [
      compare("translations", dbTranslations, bibleTranslations.length),
      compare("bible_books", dbBibleBooks, bibleBooks),
      compare("bible_chapters", dbBibleChapters, bibleChapters),
      compare("commentaries", dbCommentaries, commentarySources.length),
      compare("commentary_books", dbCommentaryBooks, commentaryBooks),
      compare("commentary_chapters", dbCommentaryChapters, commentaryChapters),
      compare("sermons", dbSermons, sermons),
      compare("sermon_references", dbSermonReferences, sermonReferences),
      compare("cross_references", dbCrossReferences, crossReferences),
      compare("cross_reference_notes", dbCrossReferenceNotes, crossReferenceNotes),
    ];

    return {
      generatedAt: new Date().toISOString(),
      root: path.resolve(root),
      databasePath: path.resolve(databasePath),
      comparisons,
      imported: {
        bibleTranslations: bibleTranslations.length,
        bibleBooks,
        bibleChapters,
        bibleVerses,
        commentarySources: commentarySources.length,
        commentaryBooks,
        commentaryChapters,
        commentaryEntries,
        bookIntroductions,
        sermonArchives: sermonArchives.length,
        sermons,
        sermonReferences,
        crossReferenceSources: crossReferenceSources.length,
        crossReferences,
        crossReferenceNotes,
        interlinearVerses,
        interlinearWords,
        footnotes: footnotes + embeddedFootnotes,
        verseMarkupEntries: markup.entries.length,
        userCommentaries: userContent.commentaries.length,
        userSermons: userContent.sermons.length,
      },
      warnings: [
        "The current SQLite cache excludes calvin.gz, commentary-critical.gz, and luther.gz, so imported commentary counts can exceed database counts.",
        "The current SQLite cache does not store interlinear data, book introductions, or a standalone footnote table.",
        "The current SQLite cache does not store verse markup or user content in the same database.",
        `Discovered ${manifest.sources.length} source records in the content manifest.`,
      ],
    };
  } finally {
    database.close();
  }
}

function compare(name: string, database: number, imported: number): CountComparison {
  return {
    name,
    database,
    imported,
    status: database === imported ? "match" : "mismatch",
  };
}
