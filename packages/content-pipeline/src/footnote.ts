import { readJsonFile } from "./gzip.js";

export interface FootnoteReference {
  readonly chapter: number;
  readonly verse: number;
}

export interface FootnoteRecord {
  readonly id: string;
  readonly translationId: string;
  readonly bookId: string;
  readonly chapter: number;
  readonly noteId: number | null;
  readonly caller: string;
  readonly text: string;
  readonly reference: FootnoteReference | null;
  readonly source: "external" | "embedded";
}

export interface FootnoteArchive {
  readonly translationId: string;
  readonly footnotes: readonly FootnoteRecord[];
}

export function importFootnoteArchive(filePath: string, translationId?: string): FootnoteArchive {
  const raw = readJsonFile(filePath) as {
    readonly translation_id?: unknown;
    readonly translationId?: unknown;
    readonly footnotes?: unknown;
    readonly chapters?: unknown;
  };

  const resolvedTranslationId =
    translationId ??
    (typeof raw.translation_id === "string" ? raw.translation_id : undefined) ??
    (typeof raw.translationId === "string" ? raw.translationId : undefined) ??
    pathTranslationId(filePath);

  if (Array.isArray(raw.footnotes)) {
    return {
      translationId: resolvedTranslationId,
      footnotes: raw.footnotes
        .map((note, index) => normalizeExternalFootnote(note, resolvedTranslationId, index))
        .filter((note): note is FootnoteRecord => note !== null),
    };
  }

  if (Array.isArray(raw.chapters)) {
    const footnotes: FootnoteRecord[] = [];
    for (const chapterRecord of raw.chapters) {
      if (typeof chapterRecord !== "object" || chapterRecord === null) continue;
      const record = chapterRecord as {
        readonly book_id?: unknown;
        readonly bookId?: unknown;
        readonly chapter?: unknown;
        readonly data?: unknown;
      };
      const bookId = typeof record.book_id === "string"
        ? record.book_id
        : typeof record.bookId === "string"
          ? record.bookId
          : null;
      const chapter = typeof record.chapter === "number" && Number.isInteger(record.chapter) ? record.chapter : null;
      if (bookId === null || chapter === null) continue;

      const sourceChapter =
        typeof record.data === "object" && record.data !== null
          ? (record.data as { readonly chapter?: unknown }).chapter
          : undefined;
      const chapterFootnotes = Array.isArray((sourceChapter as { readonly footnotes?: unknown })?.footnotes)
        ? ((sourceChapter as { readonly footnotes: unknown[] }).footnotes)
        : [];

      chapterFootnotes.forEach((note, index) => {
        const normalized = normalizeEmbeddedFootnote(note, resolvedTranslationId, bookId, chapter, index);
        if (normalized !== null) footnotes.push(normalized);
      });
    }

    return { translationId: resolvedTranslationId, footnotes };
  }

  throw new Error(`Footnote archive has neither footnotes nor chapters: ${filePath}`);
}

function normalizeExternalFootnote(
  value: unknown,
  translationId: string,
  index: number,
): FootnoteRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const note = value as {
    readonly book_id?: unknown;
    readonly bookId?: unknown;
    readonly chapter?: unknown;
    readonly noteId?: unknown;
    readonly caller?: unknown;
    readonly text?: unknown;
    readonly reference?: unknown;
    readonly verse?: unknown;
  };

  const bookId = typeof note.book_id === "string"
    ? note.book_id
    : typeof note.bookId === "string"
      ? note.bookId
      : null;
  const chapter = typeof note.chapter === "number" && Number.isInteger(note.chapter) ? note.chapter : null;
  if (bookId === null || chapter === null) return null;

  const noteId = typeof note.noteId === "number" && Number.isInteger(note.noteId) ? note.noteId : null;
  const reference = normalizeFootnoteReference(note.reference, note.verse, chapter);
  const text = typeof note.text === "string" ? note.text : "";
  const caller = typeof note.caller === "string" ? note.caller : "";

  return {
    id: `${translationId}|${bookId}|${chapter}|${noteId ?? `external-${index}`}`,
    translationId,
    bookId,
    chapter,
    noteId,
    caller,
    text,
    reference,
    source: "external",
  };
}

function normalizeEmbeddedFootnote(
  value: unknown,
  translationId: string,
  bookId: string,
  chapter: number,
  index: number,
): FootnoteRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const note = value as {
    readonly noteId?: unknown;
    readonly caller?: unknown;
    readonly text?: unknown;
    readonly reference?: unknown;
    readonly verse?: unknown;
  };

  const noteId = typeof note.noteId === "number" && Number.isInteger(note.noteId) ? note.noteId : null;
  const text = typeof note.text === "string" ? note.text : "";
  if (text === "") return null;

  return {
    id: `${translationId}|${bookId}|${chapter}|${noteId ?? `embedded-${index}`}`,
    translationId,
    bookId,
    chapter,
    noteId,
    caller: typeof note.caller === "string" ? note.caller : "",
    text,
    reference: normalizeFootnoteReference(note.reference, note.verse, chapter),
    source: "embedded",
  };
}

function normalizeFootnoteReference(
  value: unknown,
  verseValue: unknown,
  chapter: number,
): FootnoteReference | null {
  if (typeof value === "object" && value !== null) {
    const reference = value as { readonly chapter?: unknown; readonly verse?: unknown };
    const referenceChapter =
      typeof reference.chapter === "number" && Number.isInteger(reference.chapter) ? reference.chapter : chapter;
    const referenceVerse =
      typeof reference.verse === "number" && Number.isInteger(reference.verse) ? reference.verse : null;
    if (referenceChapter > 0 && referenceVerse !== null && referenceVerse > 0) {
      return { chapter: referenceChapter, verse: referenceVerse };
    }
  }

  if (typeof verseValue === "number" && Number.isInteger(verseValue) && verseValue > 0) {
    return { chapter, verse: verseValue };
  }

  return null;
}

function pathTranslationId(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() ?? filePath;
  return base.replace(/_footnotes\.json\.gz$/i, "").replace(/_translation\.json\.gz$/i, "").toUpperCase();
}
