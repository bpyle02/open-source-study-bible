import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BOOKS } from "@ossb/domain";
import type { BibleChapter, BibleSegment, BibleTranslation, BibleVerse, BibleWord } from "./bible.js";
import type { CommentaryChapter, CommentaryEntry, CommentaryReferenceNote, CommentarySource } from "./commentary.js";
import type { FootnoteRecord } from "./footnote.js";
import { decodeEntities, markupToMarkdown, parseEswordMarkup } from "./eswordMarkup.js";

// e-Sword modules are SQLite databases. The x-variants (.bblx, .cmtx) hold RTF
// text, and the i-variants (.bbli, .cmti) hold HTML text. Both share a schema.
// Some modules store their text as BLOB_TEXT in an e-Sword encoding that is not
// yet readable; those modules fail the import with a clear error.
export const ESWORD_BIBLE_EXTENSIONS: readonly string[] = [".bbli", ".bblx"];
export const ESWORD_COMMENTARY_EXTENSIONS: readonly string[] = [".cmti", ".cmtx"];
export const ESWORD_CROSS_REFERENCE_EXTENSIONS: readonly string[] = [".refi", ".refx"];
export const ESWORD_LEXICON_EXTENSIONS: readonly string[] = [".lexi", ".lexx"];
// e-Sword's shared section-heading database (headings.en).
export const ESWORD_HEADINGS_EXTENSIONS: readonly string[] = [".en"];

const MAX_VERSE_RANGE = 200;

export function isEswordModulePath(filePath: string): boolean {
  return [...ESWORD_BIBLE_EXTENSIONS, ...ESWORD_COMMENTARY_EXTENSIONS].includes(path.extname(filePath).toLowerCase());
}

/**
 * e-Sword's premium modules are protected by a product key. They remain valid
 * SQLite databases, but their text columns contain opaque byte streams and the
 * file carries a `sqliteplus_license` marker. We deliberately do not try to
 * decode that access control; use an unlocked copy from the publisher instead.
 */
export function isEswordModuleEncrypted(filePath: string): boolean {
  const database = openModule(filePath);
  try {
    if (hasTable(database, "sqliteplus_license")) {
      const row = database.prepare("SELECT 1 AS found FROM sqliteplus_license LIMIT 1").get();
      if (row !== undefined) return true;
    }
    for (const table of ESWORD_TEXT_TABLES) {
      if (!hasTable(database, table)) continue;
      const columns = (database.prepare(`PRAGMA table_info("${table}")`).all() as unknown as readonly { name: string }[])
        .map((column) => column.name);
      for (const column of ESWORD_TEXT_COLUMNS) {
        if (!columns.includes(column)) continue;
        const value = database.prepare(
          `SELECT typeof("${column}") AS kind FROM "${table}" WHERE "${column}" IS NOT NULL LIMIT 1`,
        ).get() as { kind: string } | undefined;
        if (value?.kind === "blob") return true;
      }
    }
    return false;
  } finally {
    database.close();
  }
}

function assertReadableModule(filePath: string): void {
  if (isEswordModuleEncrypted(filePath)) {
    throw new Error(
      `e-Sword module ${filePath} is encrypted/premium (sqliteplus_license). ` +
      "Use an unlocked .bbli/.bblx copy from the publisher or export it from e-Sword with a valid product key.",
    );
  }
}

const ESWORD_TEXT_TABLES = [
  "Bible",
  "Commentary",
  "BookCommentary",
  "ChapterCommentary",
  "VerseCommentary",
  "Books",
  "Chapters",
  "Verses",
] as const;

const ESWORD_TEXT_COLUMNS = ["Scripture", "Comments", "Definition", "Data", "Notes", "Content"] as const;

function hasTable(database: DatabaseSync, tableName: string): boolean {
  return database.prepare(
    "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).get(tableName) !== undefined;
}

export function importEswordBible(filePath: string): BibleTranslation {
  assertReadableModule(filePath);
  const database = openModule(filePath);
  try {
    requireColumns(database, "Bible", ["Book", "Chapter", "Verse", "Scripture"], filePath);
    const details = readDetails(database);
    const translationId = (detail(details, "Abbreviation") || path.basename(filePath, path.extname(filePath))).toUpperCase();

    const rows = database.prepare(
      "SELECT Book AS book, Chapter AS chapter, Verse AS verse, Scripture AS scripture FROM Bible ORDER BY Book, Chapter, Verse",
    ).all() as unknown as readonly { book: number; chapter: number; verse: number; scripture: unknown }[];

    const groups = new Map<string, { bookId: string; bookName: string; chapter: number; rows: { verse: number; markup: string }[] }>();
    const books = new Map<string, string>();
    for (const row of rows) {
      const book = bookByNumber(row.book);
      if (!book) continue;
      books.set(book.id, book.name);
      const key = `${book.id}:${row.chapter}`;
      const group = groups.get(key) ?? { bookId: book.id, bookName: book.name, chapter: row.chapter, rows: [] };
      group.rows.push({ verse: row.verse, markup: textOf(row.scripture, filePath, "Bible.Scripture") ?? "" });
      groups.set(key, group);
    }

    const chapters: BibleChapter[] = [...groups.values()].map((group) => ({
      bookId: group.bookId,
      bookName: group.bookName,
      chapter: group.chapter,
      heading: `${group.bookName} ${group.chapter}`,
      blocks: bibleBlocks(group.rows),
    }));

    return {
      translationId,
      books: [...books].map(([id, name]) => ({ id, name })),
      chapters,
    };
  } finally {
    database.close();
  }
}

export function importEswordCommentary(filePath: string, sourceId: string): CommentarySource {
  assertReadableModule(filePath);
  const database = openModule(filePath);
  try {
    const details = readDetails(database);
    const title = detail(details, "Title") || detail(details, "Description") || detail(details, "Abbreviation") || sourceId;
    const dateWritten = detail(details, "PublishDate") || detail(details, "VersionDate") || "Date not recorded";

    const rows = commentaryRows(database, filePath);

    const bookIds = new Map<string, string>();
    const introductions = new Map<string, string[]>();
    const chapterEntries = new Map<string, { bookId: string; chapter: number; entries: CommentaryEntry[] }>();
    const footnoteRecords: FootnoteRecord[] = [];
    // The notes module carries the translation abbreviation ("NET."), while
    // the Bible itself uses "NET", so trailing punctuation is dropped.
    const footnoteTranslationId = (detail(details, "Abbreviation") || "NET")
      .replace(/[.\s]+$/, "")
      .toUpperCase();
    const noteRows = rows.map((row) => splitEswordNotes(row.comments ?? ""));
    // A notes module (NET) is not a commentary. Its remaining rows are usually
    // repeated promotional boilerplate, so they are not published as comments.
    const isNoteModule = noteRows.some((notes) => notes.length > 0);
    // Treasury of Scripture Knowledge modules are verse cross-references; the
    // reader shows them in the References tab of the verse popup.
    const isReferenceModule = /^tsk/i.test(sourceId) || /treasury of scripture knowledge/i.test(title);
    const referenceNotes: CommentaryReferenceNote[] = [];

    for (const [rowIndex, row] of rows.entries()) {
      const book = bookByNumber(row.book);
      if (!book) continue;
      bookIds.set(book.id, book.name);

      // Note-style rows (NET's tn/sn/tc/map notes) belong in the footnote
      // table, not the commentary, so they show in the verse popup.
      const notes = noteRows[rowIndex]!;
      if (notes.length > 0) {
        for (const [index, note] of notes.entries()) {
          footnoteRecords.push({
            id: `${sourceId}:${book.id}:${row.chapterBegin}:${row.verseBegin}:${note.noteId ?? "x"}:${index}`,
            translationId: footnoteTranslationId,
            bookId: book.id,
            chapter: row.chapterBegin,
            noteId: note.noteId,
            caller: note.caller,
            text: note.text,
            reference: { chapter: row.chapterBegin, verse: row.verseBegin },
            source: "embedded",
          });
        }
        continue;
      }
      if (isNoteModule) continue;

      if (isReferenceModule) {
        if (row.chapterBegin <= 0 || row.verseBegin <= 0) continue;
        const text = markupToMarkdown(row.comments ?? "");
        if (text === "") continue;
        const sameChapter = row.chapterEnd <= 0 || row.chapterEnd === row.chapterBegin;
        referenceNotes.push({
          bookId: book.id,
          chapter: row.chapterBegin,
          verse: row.verseBegin,
          endVerse: sameChapter && row.verseEnd > row.verseBegin ? row.verseEnd : null,
          title,
          text,
        });
        continue;
      }

      const text = markupToMarkdown(row.comments ?? "");
      if (text === "") continue;

      if (row.chapterBegin <= 0) {
        introductions.set(book.id, [...(introductions.get(book.id) ?? []), text]);
        continue;
      }

      const key = `${book.id}:${row.chapterBegin}`;
      let chapter = chapterEntries.get(key);
      if (!chapter) {
        chapter = { bookId: book.id, chapter: row.chapterBegin, entries: [] };
        chapterEntries.set(key, chapter);
      }

      if (row.verseBegin <= 0) {
        chapter.entries.push({ verse: null, verses: [], text, format: "markdown", kind: "chapter" });
        continue;
      }

      const sameChapter = row.chapterEnd <= 0 || row.chapterEnd === row.chapterBegin;
      const lastVerse = sameChapter && row.verseEnd >= row.verseBegin ? row.verseEnd : row.verseBegin;
      const verses = verseRange(row.verseBegin, Math.min(lastVerse, row.verseBegin + MAX_VERSE_RANGE - 1));
      chapter.entries.push({
        verse: row.verseBegin,
        verses,
        text,
        format: "markdown",
        kind: verses.length > 1 ? "passage" : "verse",
      });
    }

    const chapters: CommentaryChapter[] = [...chapterEntries.values()]
      .filter((chapter) => chapter.entries.length > 0)
      .sort((left, right) => left.bookId.localeCompare(right.bookId) || left.chapter - right.chapter);

    return {
      id: sourceId,
      title,
      author: detail(details, "Author") || "Unknown",
      dateWritten,
      books: [...bookIds].map(([id, name]) => ({ id, names: [name] })),
      chapters,
      bookIntroductions: [...introductions].map(([bookId, texts]) => ({ bookId, text: texts.join("\n\n") })),
      ...(footnoteRecords.length > 0
        ? { footnotes: { translationId: footnoteTranslationId, footnotes: footnoteRecords } }
        : {}),
      ...(referenceNotes.length > 0 ? { referenceNotes } : {}),
    };
  } finally {
    database.close();
  }
}

/**
 * Splits a NET-style note row into individual footnotes. Each caller is
 * `{\cf6\super N}` and the first bold label after it is the note type
 * (tn = translator note, sn = study note, tc = textual criticism, map).
 */
function splitEswordNotes(raw: string): { noteId: number | null; caller: string; text: string }[] {
  const markers = [...raw.matchAll(/\{\\cf6\\super\s+(\d+)\}/g)];
  if (markers.length === 0) return [];
  const notes: { noteId: number | null; caller: string; text: string }[] = [];
  for (const [index, marker] of markers.entries()) {
    const start = (marker.index ?? 0) + marker[0].length;
    const end = markers[index + 1]?.index ?? raw.length;
    const chunk = raw.slice(start, end);
    const typeMatch = /\{\\b\s+([a-z]+)\}/i.exec(chunk);
    if (!typeMatch) continue;
    const caller = typeMatch[1]!.toLowerCase();
    const withoutType = chunk.slice(0, typeMatch.index) + chunk.slice(typeMatch.index + typeMatch[0].length);
    const text = markupToMarkdown(withoutType);
    if (text === "") continue;
    notes.push({ noteId: Number(marker[1]), caller, text });
  }
  return notes;
}

export interface SectionHeading {
  readonly bookId: string;
  readonly chapter: number;
  readonly verse: number;
  readonly title: string;
}

export interface HeadingsSource {
  readonly entries: readonly SectionHeading[];
}

/**
 * Imports e-Sword's shared `headings.en` database. It supplies section
 * headings for Bible modules that do not carry their own (for example BSB 1.2).
 */
export function importEswordHeadings(filePath: string): HeadingsSource {
  assertReadableModule(filePath);
  const database = openModule(filePath);
  try {
    requireColumns(database, "Headings", ["Book", "Chapter", "Verse", "Title"], filePath);
    const rows = database.prepare(
      "SELECT Book AS book, Chapter AS chapter, Verse AS verse, Title AS title FROM Headings ORDER BY Book, Chapter, Verse",
    ).all() as unknown as readonly { book: number; chapter: number; verse: number; title: unknown }[];
    const entries: SectionHeading[] = [];
    for (const row of rows) {
      const book = bookByNumber(row.book);
      if (!book) continue;
      const title = typeof row.title === "string" ? row.title.trim() : "";
      if (title === "") continue;
      entries.push({ bookId: book.id, chapter: row.chapter, verse: row.verse, title });
    }
    return { entries };
  } finally {
    database.close();
  }
}

export interface LexiconEntry {
  readonly topic: string;
  readonly definition: string;
}

export interface LexiconSource {
  readonly id: string;
  readonly title: string;
  readonly abbreviation: string;
  readonly entries: readonly LexiconEntry[];
}

/**
 * Imports a `.lexi`/`.lexx` dictionary module. Entries are keyed by Strong's
 * number (H7225, G3056) or morphology code (H8804, G5656), which is exactly what
 * interlinear Bibles attach to their words.
 */
export function importEswordLexicon(filePath: string, sourceId: string): LexiconSource {
  assertReadableModule(filePath);
  const database = openModule(filePath);
  try {
    const tables = new Set(
      (database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as unknown as readonly { name: string }[])
        .map((table) => table.name),
    );
    const table = tableNamed(tables, ["Lexicon", "Dictionary"]);
    if (!table) throw new Error(`e-Sword module ${filePath} has no Lexicon table.`);
    requireColumns(database, table, ["Topic", "Definition"], filePath);

    const details = readDetails(database);
    const rows = database.prepare(`SELECT Topic AS topic, Definition AS definition FROM "${table}"`)
      .all() as unknown as readonly { topic: unknown; definition: unknown }[];
    const entries = new Map<string, string>();
    for (const row of rows) {
      const topic = typeof row.topic === "string" ? row.topic.trim().toUpperCase() : "";
      if (topic === "" || entries.has(topic)) continue;
      const definition = textOf(row.definition, filePath, `${table}.Definition`);
      if (definition === null || definition.trim() === "") continue;
      entries.set(topic, markupToMarkdown(definition));
    }

    return {
      id: sourceId,
      title: detail(details, "Title") || detail(details, "Abbreviation") || sourceId,
      abbreviation: detail(details, "Abbreviation") || sourceId,
      entries: [...entries].map(([topic, definition]) => ({ topic, definition })),
    };
  } finally {
    database.close();
  }
}

interface CommentaryRow {
  readonly book: number;
  readonly chapterBegin: number;
  readonly verseBegin: number;
  readonly chapterEnd: number;
  readonly verseEnd: number;
  readonly comments: string | null;
}

// Commentary modules store book, chapter, and verse comments in separate
// tables. Current e-Sword files use BookCommentary, ChapterCommentary, and
// VerseCommentary, and some use Books, Chapters, and Verses. A single Commentary
// table is also accepted. Rows are normalized to one shape: book comments have
// chapter and verse 0, and chapter comments have verse 0.
function commentaryRows(database: DatabaseSync, filePath: string): CommentaryRow[] {
  const tables = new Set(
    (database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as unknown as readonly { name: string }[])
      .map((table) => table.name),
  );
  const rows: CommentaryRow[] = [];

  const bookTable = tableNamed(tables, ["BookCommentary", "Books"]);
  if (bookTable) {
    requireColumns(database, bookTable, ["Book", "Comments"], filePath);
    const found = database.prepare(`SELECT Book AS book, Comments AS comments FROM "${bookTable}"`)
      .all() as unknown as readonly { book: number; comments: unknown }[];
    for (const row of found) {
      rows.push({
        book: row.book,
        chapterBegin: 0,
        verseBegin: 0,
        chapterEnd: 0,
        verseEnd: 0,
        comments: textOf(row.comments, filePath, `${bookTable}.Comments`),
      });
    }
  }

  const chapterTable = tableNamed(tables, ["ChapterCommentary", "Chapters"]);
  if (chapterTable) {
    requireColumns(database, chapterTable, ["Book", "Chapter", "Comments"], filePath);
    const found = database.prepare(`SELECT Book AS book, Chapter AS chapter, Comments AS comments FROM "${chapterTable}"`)
      .all() as unknown as readonly { book: number; chapter: number; comments: unknown }[];
    for (const row of found) {
      rows.push({
        book: row.book,
        chapterBegin: row.chapter,
        verseBegin: 0,
        chapterEnd: 0,
        verseEnd: 0,
        comments: textOf(row.comments, filePath, `${chapterTable}.Comments`),
      });
    }
  }

  for (const table of [tableNamed(tables, ["VerseCommentary", "Verses"]), tableNamed(tables, ["Commentary"])]) {
    if (!table) continue;
    requireColumns(database, table, ["Book", "ChapterBegin", "VerseBegin", "ChapterEnd", "VerseEnd", "Comments"], filePath);
    const found = database.prepare(
      `SELECT Book AS book, ChapterBegin AS chapterBegin, VerseBegin AS verseBegin,
              ChapterEnd AS chapterEnd, VerseEnd AS verseEnd, Comments AS comments
       FROM "${table}"`,
    ).all() as unknown as readonly (Omit<CommentaryRow, "comments"> & { comments: unknown })[];
    for (const row of found) {
      rows.push({ ...row, comments: textOf(row.comments, filePath, `${table}.Comments`) });
    }
  }

  if (!bookTable && !chapterTable && !tableNamed(tables, ["VerseCommentary", "Verses", "Commentary"])) {
    throw new Error(`e-Sword module ${filePath} has no commentary tables.`);
  }

  return rows.sort((left, right) =>
    left.book - right.book || left.chapterBegin - right.chapterBegin || left.verseBegin - right.verseBegin);
}

function tableNamed(tables: ReadonlySet<string>, candidates: readonly string[]): string | null {
  return candidates.find((candidate) => tables.has(candidate)) ?? null;
}

function textOf(value: unknown, filePath: string, column: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  throw new Error(
    `e-Sword module ${filePath} stores ${column} in an encoded BLOB_TEXT format that the importer cannot read yet.`,
  );
}

function openModule(filePath: string): DatabaseSync {
  try {
    return new DatabaseSync(filePath, { readOnly: true });
  } catch (error) {
    throw new Error(`Could not open e-Sword module ${filePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

function requireColumns(database: DatabaseSync, table: string, columns: readonly string[], filePath: string): void {
  const found = (database.prepare(`PRAGMA table_info("${table}")`).all() as unknown as readonly { name: string }[])
    .map((column) => column.name.toLowerCase());
  const missing = columns.filter((column) => !found.includes(column.toLowerCase()));
  if (found.length === 0) throw new Error(`e-Sword module ${filePath} has no ${table} table.`);
  if (missing.length > 0) {
    throw new Error(`e-Sword module ${filePath} ${table} table is missing column(s): ${missing.join(", ")}.`);
  }
}

function readDetails(database: DatabaseSync): Readonly<Record<string, unknown>> {
  const hasDetails = database.prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'Details'").get();
  if (!hasDetails) return {};
  return (database.prepare("SELECT * FROM Details LIMIT 1").get() as Record<string, unknown> | undefined) ?? {};
}

function detail(details: Readonly<Record<string, unknown>>, name: string): string {
  const key = Object.keys(details).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  const value = key === undefined ? undefined : details[key];
  return typeof value === "string" ? decodeEntities(value).trim() : "";
}

function bookByNumber(number: number): { readonly id: string; readonly name: string } | null {
  const book = BOOKS.find((candidate) => candidate.order === number);
  return book ? { id: book.id, name: book.name } : null;
}

function verseRange(start: number, end: number): number[] {
  const verses: number[] = [];
  for (let verse = start; verse <= end; verse += 1) verses.push(verse);
  return verses;
}

function bibleBlocks(rows: readonly { verse: number; markup: string }[]): BibleChapter["blocks"][number][] {
  const blocks: BibleChapter["blocks"][number][] = [];
  let currentVerses: BibleVerse[] = [];
  let inInterlinearRun = false;
  const flush = () => {
    if (currentVerses.length > 0) blocks.push({ type: "paragraph", verses: currentVerses });
    currentVerses = [];
    inInterlinearRun = false;
  };

  for (const row of rows) {
    // The BSB interlinear modules store one table cell per English word with
    // the original text, transliteration, Strong's number, and morphology.
    const interlinear = interlinearVerse(row.markup);
    if (interlinear) {
      if (!inInterlinearRun) flush();
      inInterlinearRun = true;
      if (interlinear.heading) {
        flush();
        blocks.push({ type: "heading", text: interlinear.heading });
        inInterlinearRun = true;
      }
      if (row.verse > 0) {
        currentVerses.push({ number: row.verse, segments: interlinear.segments, footnotes: [] });
      }
      continue;
    }
    inInterlinearRun = false;

    const parsed = bibleTokens(row.markup);
    if (row.verse <= 0) {
      const text = [...parsed.headings, parsed.text].join(" ").replace(/\s+/g, " ").trim();
      if (text !== "") {
        flush();
        blocks.push({ type: "heading", text });
      }
      continue;
    }
    if (parsed.paragraphBreak || parsed.headings.length > 0) flush();
    for (const heading of parsed.headings) blocks.push({ type: "heading", text: heading });
    if (parsed.segments.length === 0) continue;
    currentVerses.push({ number: row.verse, segments: parsed.segments, footnotes: parsed.footnotes });
  }
  flush();
  return blocks;
}

function bibleTokens(markup: string): {
  readonly segments: readonly BibleSegment[];
  readonly footnotes: readonly string[];
  readonly headings: readonly string[];
  readonly paragraphBreak: boolean;
  readonly text: string;
} {
  const segments: BibleSegment[] = [];
  const footnotes: string[] = [];
  const headings: string[] = [];
  let paragraphBreak = false;

  for (const token of parseEswordMarkup(markup)) {
    if (token.type === "text") {
      segments.push({
        text: token.text,
        red: token.red,
        bold: token.bold,
        ...(token.italic ? { italic: true } : {}),
      });
    } else if (token.type === "break") segments.push({ text: "\n", red: false, bold: false });
    else if (token.type === "paragraph") paragraphBreak = true;
    else if (token.type === "heading") headings.push(token.text);
    else if (token.type === "note") segments.push({ text: token.text, red: false, bold: false, marker: "note" });
    else footnotes.push(token.text);
  }

  const trimmed = trimSegments(segments);
  return {
    segments: trimmed,
    footnotes,
    headings,
    paragraphBreak,
    text: trimmed.map((segment) => segment.text).join(""),
  };
}

function trimSegments(segments: readonly BibleSegment[]): BibleSegment[] {
  const result = segments.map((segment) => ({ ...segment }));
  while (result.length > 0 && result[0]!.text.trim() === "") result.shift();
  while (result.length > 0 && result[result.length - 1]!.text.trim() === "") result.pop();
  if (result.length > 0) {
    result[0] = { ...result[0]!, text: result[0]!.text.replace(/^\s+/, "") };
    const last = result[result.length - 1]!;
    result[result.length - 1] = { ...last, text: last.text.replace(/\s+$/, "") };
  }
  return result.filter((segment) => segment.text !== "");
}

/**
 * Parses the BSB interlinear layout: one cell per English word containing the
 * English gloss, Strong's/morphology codes, transliteration, and the Hebrew or
 * Greek original. Regular Bibles never match this shape.
 */
function interlinearVerse(markup: string): { heading: string | null; segments: BibleSegment[] } | null {
  if (!/<m[m]?>/i.test(markup) || !/<(?:td|div)\b/i.test(markup)) return null;
  const firstCell = markup.search(/<(?:td|div)\b/i);
  const heading = firstCell > 0 ? plainMarkupText(markup.slice(0, firstCell)) : "";
  const segments: BibleSegment[] = [];

  for (const match of markup.matchAll(/<(?:td|div)\b[^>]*>([\s\S]*?)<\/(?:td|div)>/gi)) {
    const cell = match[1]!;
    const englishMatch = /<m[m]?>([\s\S]*?)<\/m[m]?>/i.exec(cell);
    if (!englishMatch) continue;
    const english = plainMarkupText(englishMatch[1]!).trim();
    if (english === "") continue;
    const numbers = [...cell.matchAll(/<num>([\s\S]*?)<\/num>/gi)]
      .map((entry) => plainMarkupText(entry[1]!).trim())
      .filter((entry) => entry !== "");
    const sup = (color: string): string => {
      const match = new RegExp(
        `<sup>\\s*<font color=['"]${color}['"]>([\\s\\S]*?)</font>`,
        "i",
      ).exec(cell);
      return match ? plainMarkupText(match[1]!).trim() : "";
    };
    const morphology = sup("blue");
    const transliteration = sup("grey");
    const original = sup("olive");
    // e-Sword reserves the high number ranges for morphology codes:
    // H8675+ for Hebrew stems, G5625+ for Greek tense/voice/mood.
    const isMorphology = (number: string): boolean =>
      /^H\d+$/i.test(number)
        ? Number(number.slice(1)) > 8674
        : /^G\d+$/i.test(number) && Number(number.slice(1)) > 5624;
    const word: BibleWord = {
      text: english,
      original: original || null,
      transliteration: transliteration || null,
      strongs: numbers.filter((number) => /^[HG]\d+$/i.test(number) && !isMorphology(number)),
      morphology: numbers.filter(isMorphology).join(" ") || morphology || null,
    };
    segments.push({
      text: segments.length === 0 ? english : ` ${english}`,
      red: false,
      bold: false,
      word,
    });
  }

  if (segments.length === 0) return null;
  return { heading: heading || null, segments };
}

function plainMarkupText(markup: string): string {
  return decodeEntities(markup.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, " "))
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
