import { readJsonFile } from "./gzip.js";
import { importEswordBible, isEswordModulePath } from "./esword.js";
import { normalizeBookName } from "@ossb/domain";

/** Original-language data attached to one English interlinear word. */
export interface BibleWord {
  readonly text: string;
  readonly original: string | null;
  readonly transliteration: string | null;
  readonly strongs: readonly string[];
  readonly morphology: string | null;
}

export interface BibleSegment {
  readonly text: string;
  readonly red: boolean;
  readonly bold: boolean;
  readonly italic?: boolean;
  /** Footnote/reference marker; `text` is the label shown in the passage. */
  readonly marker?: "note" | "reference" | null;
  /** Present when this segment is an interlinear word. */
  readonly word?: BibleWord | null;
}

export interface BibleVerse {
  readonly number: number;
  readonly segments: readonly BibleSegment[];
  readonly footnotes: readonly string[];
}

export interface BibleChapter {
  readonly bookId: string;
  readonly bookName: string;
  readonly chapter: number;
  readonly heading: string;
  readonly blocks: readonly {
    readonly type: "heading" | "paragraph";
    readonly text?: string;
    readonly verses?: readonly BibleVerse[];
  }[];
}

export interface BibleTranslation {
  readonly translationId: string;
  readonly books: readonly { readonly id: string; readonly name: string }[];
  readonly chapters: readonly BibleChapter[];
}

interface RawBibleChapter {
  readonly book_id?: unknown;
  readonly chapter?: unknown;
  readonly data?: {
    readonly chapter?: {
      readonly number?: unknown;
      readonly content?: unknown;
    };
  };
}

interface RawBook {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly commonName?: unknown;
}

export function importBibleArchive(filePath: string): BibleTranslation {
  if (isEswordModulePath(filePath)) return importEswordBible(filePath);
  const raw = readJsonFile(filePath) as {
    readonly translation_id?: unknown;
    readonly books?: unknown;
    readonly chapters?: unknown;
  };

  const translationId =
    typeof raw.translation_id === "string" && raw.translation_id.trim() !== ""
      ? raw.translation_id
      : pathBasenameTranslationId(filePath);

  const books = Array.isArray(raw.books)
    ? raw.books
        .map((book) => normalizeBook(book))
        .filter((book): book is { id: string; name: string } => book !== null)
    : [];

  const bookNames = new Map(books.map((book) => [book.id, book.name]));
  const chapters = Array.isArray(raw.chapters)
    ? raw.chapters
        .map((chapter) => normalizeChapter(chapter, bookNames))
        .filter((chapter): chapter is BibleChapter => chapter !== null)
    : [];

  return { translationId, books, chapters };
}

function normalizeBook(value: unknown): { id: string; name: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as RawBook;
  if (typeof record.id !== "string" || record.id === "") return null;
  const name =
    typeof record.name === "string"
      ? record.name
      : typeof record.commonName === "string"
        ? record.commonName
        : record.id;
  return { id: record.id, name };
}

function normalizeChapter(
  value: unknown,
  bookNames: ReadonlyMap<string, string>,
): BibleChapter | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as RawBibleChapter;
  if (typeof record.book_id !== "string" || !(record.book_id in Object.fromEntries(bookNames))) {
    // Keep validation simple here; unknown books are skipped by the caller's map check below.
  }
  if (typeof record.book_id !== "string") return null;
  if (typeof record.chapter !== "number" || !Number.isInteger(record.chapter)) return null;
  if (!bookNames.has(record.book_id)) return null;

  const sourceChapter = record.data?.chapter;
  const content = Array.isArray(sourceChapter?.content) ? sourceChapter.content : [];
  const blocks: BibleChapter["blocks"][number][] = [];
  let currentVerses: BibleVerse[] = [];

  const flushVerses = () => {
    if (currentVerses.length > 0) {
      blocks.push({ type: "paragraph", verses: currentVerses });
      currentVerses = [];
    }
  };

  for (const item of content) {
    if (typeof item !== "object" || item === null) continue;
    const block = item as { type?: unknown; content?: unknown; number?: unknown };
    if (block.type === "verse") {
      const verseNumber = typeof block.number === "number" && Number.isInteger(block.number) ? block.number : null;
      if (verseNumber === null) continue;
      const segments = normalizeSegments(block.content);
      currentVerses.push({ number: verseNumber, segments, footnotes: [] });
    } else if (block.type === "heading" || block.type === "hebrew_subtitle") {
      flushVerses();
      const text = Array.isArray(block.content)
        ? block.content.filter((part): part is string => typeof part === "string").join("").trim()
        : "";
      if (text !== "") blocks.push({ type: "heading", text });
    } else if (block.type === "line_break") {
      flushVerses();
    }
  }
  flushVerses();

  return {
    bookId: record.book_id,
    bookName: bookNames.get(record.book_id) ?? record.book_id,
    chapter: record.chapter,
    heading: `${bookNames.get(record.book_id) ?? record.book_id} ${record.chapter}`,
    blocks,
  };
}

function normalizeSegments(content: unknown): readonly BibleSegment[] {
  if (!Array.isArray(content)) return [];
  const segments: BibleSegment[] = [];
  let previousPoem: number | null = null;
  for (const part of content) {
    if (typeof part === "string") {
      segments.push({ text: part, red: false, bold: false });
      continue;
    }
    if (typeof part === "object" && part !== null) {
      const record = part as {
        text?: unknown;
        red?: unknown;
        bold?: unknown;
        lineBreak?: unknown;
        poem?: unknown;
      };
      if (record.lineBreak === true) {
        segments.push({ text: "\n", red: false, bold: false });
        continue;
      }
      if (typeof record.text === "string") {
        const poem = typeof record.poem === "number" && Number.isInteger(record.poem) ? record.poem : null;
        const previousEndsWithNewline = segments.at(-1)?.text.endsWith("\n") ?? false;
        if (
          poem !== null &&
          previousPoem !== null &&
          poem !== previousPoem &&
          !previousEndsWithNewline
        ) {
          segments.push({ text: "\n", red: false, bold: false });
        }
        segments.push({
          text: record.text,
          red: record.red === true,
          bold: record.bold === true,
        });
        if (poem !== null) previousPoem = poem;
      }
    }
  }
  return segments;
}

function pathBasenameTranslationId(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() ?? filePath;
  return base.replace(/_translation\.json\.gz$/i, "").toUpperCase();
}
