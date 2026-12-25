import { readJsonFile } from "./gzip.js";
import { importEswordCommentary, isEswordModulePath } from "./esword.js";
import type { FootnoteArchive } from "./footnote.js";
import { normalizeBookName } from "@ossb/domain";

export interface CommentaryEntry {
  readonly verse: number | null;
  readonly verses: readonly number[];
  readonly text: string;
  readonly format: "markdown";
  readonly kind: "verse" | "chapter" | "introduction" | "passage" | "unknown";
}

export interface CommentaryChapter {
  readonly bookId: string;
  readonly chapter: number;
  readonly entries: readonly CommentaryEntry[];
}

export interface CommentarySource {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly dateWritten: string;
  readonly books: readonly { readonly id: string; readonly names: readonly string[] }[];
  readonly chapters: readonly CommentaryChapter[];
  readonly bookIntroductions: readonly { readonly bookId: string; readonly text: string }[];
  /** Note-style rows (for example NET translator notes) are stored as footnotes. */
  readonly footnotes?: FootnoteArchive;
  /** Cross-reference-style entries (Treasury of Scripture Knowledge) for the References tab. */
  readonly referenceNotes?: readonly CommentaryReferenceNote[];
}

export interface CommentaryReferenceNote {
  readonly bookId: string;
  readonly chapter: number;
  readonly verse: number;
  readonly endVerse: number | null;
  readonly title: string;
  readonly text: string;
}

interface RawMetadata {
  readonly title?: unknown;
  readonly author?: unknown;
  readonly date_written?: unknown;
}

export function importCommentaryArchive(filePath: string, sourceId: string): CommentarySource {
  if (isEswordModulePath(filePath)) return importEswordCommentary(filePath, sourceId);
  const raw = readJsonFile(filePath) as {
    readonly metadata?: unknown;
    readonly books?: unknown;
    readonly chapters?: unknown;
  };

  const metadata = (typeof raw.metadata === "object" && raw.metadata !== null ? raw.metadata : {}) as RawMetadata;
  const title = typeof metadata.title === "string" ? metadata.title : sourceId;
  const author = typeof metadata.author === "string" ? metadata.author : "Unknown";
  const dateWritten = typeof metadata.date_written === "string" ? metadata.date_written : "Date not recorded";

  const books = Array.isArray(raw.books)
    ? raw.books
        .map((book) => {
          if (typeof book !== "object" || book === null) return null;
          const record = book as { id?: unknown; name?: unknown; commonName?: unknown; introduction?: unknown };
          if (typeof record.id !== "string" || record.id === "") return null;
          const names = [record.name, record.commonName].filter((value): value is string => typeof value === "string" && value !== "");
          const introduction = typeof record.introduction === "string" ? record.introduction : null;
          return { id: record.id, names, introduction };
        })
        .filter((book): book is { id: string; names: string[]; introduction: string | null } => book !== null)
    : [];

  const bookIntroductions = books
    .filter((book): book is { id: string; names: string[]; introduction: string } => typeof book.introduction === "string")
    .map((book) => ({ bookId: book.id, text: book.introduction }));

  const knownBookIds = new Set(books.map((book) => book.id));
  const chapters = normalizeChapters(raw.chapters, knownBookIds);

  return {
    id: sourceId,
    title,
    author,
    dateWritten,
    books: books.map((book) => ({ id: book.id, names: book.names })),
    chapters,
    bookIntroductions,
  };
}

function normalizeChapters(chapters: unknown, knownBookIds: ReadonlySet<string>): readonly CommentaryChapter[] {
  const records: { bookId: string; chapter: number; content: unknown }[] = [];

  if (Array.isArray(chapters)) {
    for (const item of chapters) {
      if (typeof item !== "object" || item === null) continue;
      const record = item as { book_id?: unknown; chapter?: unknown; data?: unknown };
      if (typeof record.book_id !== "string" || !knownBookIds.has(record.book_id)) continue;
      if (typeof record.chapter !== "number" || !Number.isInteger(record.chapter)) continue;
      const data = typeof record.data === "object" && record.data !== null ? record.data : {};
      const chapterRecord = (data as { chapter?: unknown }).chapter ?? data;
      records.push({ bookId: record.book_id, chapter: record.chapter, content: chapterRecord });
    }
  } else if (typeof chapters === "object" && chapters !== null) {
    for (const [key, value] of Object.entries(chapters)) {
      const parts = key.split(" ");
      const chapterText = parts.pop();
      const bookId = parts.join(" ");
      if (!chapterText || !/^\d+$/.test(chapterText)) continue;
      if (!knownBookIds.has(bookId)) continue;
      records.push({ bookId, chapter: Number(chapterText), content: value });
    }
  }

  return records.map((record) => ({
    bookId: record.bookId,
    chapter: record.chapter,
    entries: extractEntries(record.content),
  }));
}

function extractEntries(chapterRecord: unknown): readonly CommentaryEntry[] {
  const content = Array.isArray((chapterRecord as { content?: unknown })?.content)
    ? ((chapterRecord as { content: unknown[] }).content)
    : [];

  const entries: CommentaryEntry[] = [];
  for (const item of content) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as { type?: unknown; number?: unknown; verses?: unknown; content?: unknown };
    const text = normalizeText(record.content);
    if (text === "") continue;

    const verses = Array.isArray(record.verses)
      ? record.verses.filter((value): value is number => typeof value === "number" && Number.isInteger(value))
      : [];
    const verse =
      typeof record.number === "number" && Number.isInteger(record.number) ? record.number : null;
    const finalVerses = verse !== null ? [verse] : verses;

    entries.push({
      verse,
      verses: finalVerses,
      text,
      format: "markdown",
      kind:
        record.type === "verse"
          ? "verse"
          : record.type === "introduction"
            ? "introduction"
            : record.type === "passage"
              ? "passage"
              : "unknown",
    });
  }

  return entries;
}

function normalizeText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value
      .filter((part): part is string => typeof part === "string")
      .join("")
      .trim();
  }
  return "";
}

export function normalizedCommentaryBookName(value: string): string {
  return normalizeBookName(value);
}
