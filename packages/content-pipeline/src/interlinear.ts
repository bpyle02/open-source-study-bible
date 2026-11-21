import { readJsonFile } from "./gzip.js";

export interface InterlinearWord {
  readonly pos: number | null;
  readonly bsbPos: number | null;
  readonly language: string | null;
  readonly text: string;
  readonly transliteration: string | null;
  readonly parsing: string | null;
  readonly parsingFull: string | null;
  readonly strongs: string | null;
  readonly gloss: string | null;
}

export interface InterlinearVerse {
  readonly bookId: string;
  readonly chapter: number;
  readonly verse: number;
  readonly words: readonly InterlinearWord[];
}

export interface InterlinearArchive {
  readonly datasetId: string;
  readonly books: readonly { readonly id: string; readonly name: string }[];
  readonly verses: readonly InterlinearVerse[];
  readonly wordCount: number;
}

export function importInterlinearArchive(filePath: string): InterlinearArchive {
  const raw = readJsonFile(filePath) as {
    readonly books?: unknown;
    readonly chapters?: unknown;
  };

  const books = Array.isArray(raw.books)
    ? raw.books
        .map((book) => {
          if (typeof book !== "object" || book === null) return null;
          const record = book as { readonly id?: unknown; readonly name?: unknown; readonly commonName?: unknown };
          if (typeof record.id !== "string" || record.id === "") return null;
          const name = typeof record.name === "string"
            ? record.name
            : typeof record.commonName === "string"
              ? record.commonName
              : record.id;
          return { id: record.id, name };
        })
        .filter((book): book is { id: string; name: string } => book !== null)
    : [];

  const datasetId = books.length > 0
    ? (raw.books as { readonly datasetId?: unknown }[])[0]?.datasetId
    : undefined;
  const resolvedDatasetId = typeof datasetId === "string" ? datasetId : "bsb-interlinear";

  const verses: InterlinearVerse[] = [];
  let wordCount = 0;

  if (Array.isArray(raw.chapters)) {
    for (const chapterRecord of raw.chapters) {
      if (typeof chapterRecord !== "object" || chapterRecord === null) continue;
      const record = chapterRecord as { readonly book_id?: unknown; readonly chapter?: unknown; readonly data?: unknown };
      const bookId = typeof record.book_id === "string" ? record.book_id : null;
      const chapter = typeof record.chapter === "number" && Number.isInteger(record.chapter) ? record.chapter : null;
      if (bookId === null || chapter === null) continue;

      const sourceChapter =
        typeof record.data === "object" && record.data !== null
          ? (record.data as { readonly chapter?: unknown }).chapter
          : undefined;
      const content = Array.isArray((sourceChapter as { readonly content?: unknown })?.content)
        ? ((sourceChapter as { readonly content: unknown[] }).content)
        : [];

      for (const verseRecord of content) {
        if (typeof verseRecord !== "object" || verseRecord === null) continue;
        const item = verseRecord as { readonly verse?: unknown; readonly words?: unknown };
        const verse = typeof item.verse === "number" && Number.isInteger(item.verse) ? item.verse : null;
        if (verse === null || !Array.isArray(item.words)) continue;

        const words = item.words
          .map((word) => normalizeWord(word))
          .filter((word): word is InterlinearWord => word !== null);
        wordCount += words.length;
        verses.push({ bookId, chapter, verse, words });
      }
    }
  }

  return { datasetId: resolvedDatasetId, books, verses, wordCount };
}

function normalizeWord(value: unknown): InterlinearWord | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as {
    readonly pos?: unknown;
    readonly bsbPos?: unknown;
    readonly language?: unknown;
    readonly text?: unknown;
    readonly transliteration?: unknown;
    readonly parsing?: unknown;
    readonly parsingFull?: unknown;
    readonly strongs?: unknown;
    readonly gloss?: unknown;
  };

  if (typeof record.text !== "string") return null;

  return {
    pos: typeof record.pos === "number" && Number.isInteger(record.pos) ? record.pos : null,
    bsbPos: typeof record.bsbPos === "number" && Number.isInteger(record.bsbPos) ? record.bsbPos : null,
    language: typeof record.language === "string" ? record.language : null,
    text: record.text,
    transliteration: typeof record.transliteration === "string" ? record.transliteration : null,
    parsing: typeof record.parsing === "string" ? record.parsing : null,
    parsingFull: typeof record.parsingFull === "string" ? record.parsingFull : null,
    strongs: typeof record.strongs === "string" ? record.strongs : null,
    gloss: typeof record.gloss === "string" ? record.gloss : null,
  };
}
