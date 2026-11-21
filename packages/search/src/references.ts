import { BOOKS, findBookByName, getBook, type Book } from "@ossb/domain";

export interface PassageReference {
  readonly book: Book;
  readonly startChapter: number;
  readonly startVerse: number | null;
  readonly endChapter: number;
  readonly endVerse: number | null;
}

export interface StrongNumber {
  readonly language: "hebrew" | "greek";
  readonly code: string;
}

const BOOK_ALIASES: Readonly<Record<string, string>> = {
  psalm: "PSA",
  psalms: "PSA",
  songofsongs: "SNG",
  songofsolomon: "SNG",
  canticles: "SNG",
  revelation: "REV",
  revelations: "REV",
};

const BOOK_NAMES = [...BOOKS]
  .sort((left, right) => right.name.length - left.name.length)
  .map((book) => ({ text: book.name, book }));

export function parseStrongNumber(input: string): StrongNumber | null {
  const match = input.trim().match(/^([HG])\s*0*(\d+)$/i);
  if (!match) return null;
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const prefix = match[1]!.toUpperCase();
  return {
    language: prefix === "H" ? "hebrew" : "greek",
    code: `${prefix}${number}`,
  };
}

export function parsePassageReference(input: string): PassageReference | null {
  const value = input.trim();
  const nameMatch = matchBookName(value);
  if (nameMatch) {
    const suffix = value.slice(nameMatch.length).trim();
    return parseLocation(nameMatch.book, suffix);
  }

  // The source archives use OSIS IDs. Requiring a location after the ID
  // avoids interpreting ordinary three-letter words as references.
  const idMatch = value.match(/^([1-3]?[A-Z]{3})\b\s+(.+)$/i);
  if (!idMatch) return null;
  const book = getBook(idMatch[1]!);
  return book ? parseLocation(book, idMatch[2]!.trim()) : null;
}

function matchBookName(value: string): { book: Book; length: number } | null {
  for (const candidate of BOOK_NAMES) {
    const escaped = candidate.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\ /g, "\\s+");
    const match = value.match(new RegExp(`^${escaped}(?=\\s|\\d|$)`, "i"));
    if (match) return { book: candidate.book, length: match[0].length };
  }

  // Aliases are compared after punctuation and whitespace normalization.
  const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const [alias, bookId] of Object.entries(BOOK_ALIASES)) {
    if (!normalized.startsWith(alias)) continue;
    const book = getBook(bookId);
    if (book) {
      const consumed = value.match(/^[\s\p{L}.]+/u)?.[0].length ?? 0;
      return { book, length: consumed || alias.length };
    }
  }

  // Also accept canonical IDs in forms like "JHN 3:16".
  const id = value.match(/^([1-3]?[A-Z]{3})(?=\s|:|\d|$)/i);
  const book = id ? getBook(id[1]!) : undefined;
  return id && book ? { book, length: id[0].length } : null;
}

function parseLocation(book: Book, suffix: string): PassageReference | null {
  const match = suffix.match(
    /^(\d+)(?::(\d+)(?:\s*[-–]\s*(?:(\d+):)?(\d+))?)?$/,
  );
  if (!match) return null;

  const startChapter = Number(match[1]);
  const startVerse = match[2] === undefined ? null : Number(match[2]);
  const endChapter = match[3] === undefined ? startChapter : Number(match[3]);
  const endVerse = match[4] === undefined ? startVerse : Number(match[4]);
  if (
    !Number.isSafeInteger(startChapter) ||
    startChapter < 1 ||
    (startVerse !== null && (!Number.isSafeInteger(startVerse) || startVerse < 1)) ||
    !Number.isSafeInteger(endChapter) ||
    endChapter < startChapter ||
    (endVerse !== null && (!Number.isSafeInteger(endVerse) || endVerse < 1)) ||
    (endChapter === startChapter && startVerse !== null && endVerse !== null && endVerse < startVerse)
  ) {
    return null;
  }

  return { book, startChapter, startVerse, endChapter, endVerse };
}

export type SearchIntent =
  | { readonly type: "strong-number"; readonly value: StrongNumber }
  | { readonly type: "passage"; readonly value: PassageReference }
  | { readonly type: "lexical"; readonly query: string };

export function classifySearchQuery(input: string): SearchIntent {
  const query = input.trim();
  const strongNumber = parseStrongNumber(query);
  if (strongNumber) return { type: "strong-number", value: strongNumber };
  const passage = parsePassageReference(query);
  if (passage) return { type: "passage", value: passage };
  return { type: "lexical", query };
}

// Use the domain lookup for aliases that normalize to a canonical name, while
// retaining a small explicit set for common alternate names.
export function resolveBookName(input: string): Book | undefined {
  const normalized = input.toLowerCase().replace(/[^a-z0-9]/g, "");
  const aliasId = BOOK_ALIASES[normalized];
  return aliasId ? getBook(aliasId) : findBookByName(input);
}
