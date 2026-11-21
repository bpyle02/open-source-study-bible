import { createHash } from "node:crypto";
import { readJsonFile } from "./gzip.js";
import { findBookByName, normalizeBookName } from "@ossb/domain";

export interface SermonReference {
  readonly bookId: string | null;
  readonly bookName: string;
  readonly normalizedBookName: string;
  readonly chapter: number;
  readonly verse: number;
}

export interface SermonRecord {
  readonly id: string;
  readonly sourceId: string;
  readonly title: string;
  readonly author: string;
  readonly dateWritten: string;
  readonly text: string;
  readonly references: readonly SermonReference[];
}

export interface SermonArchive {
  readonly sourceId: string;
  readonly title: string;
  readonly author: string;
  readonly dateWritten: string;
  readonly sermons: readonly SermonRecord[];
}

interface RawSermon {
  readonly title?: unknown;
  readonly author?: unknown;
  readonly date_written?: unknown;
  readonly text?: unknown;
  readonly references?: unknown;
}

export function importSermonArchive(filePath: string, sourceId: string): SermonArchive {
  const raw = readJsonFile(filePath) as {
    readonly metadata?: unknown;
    readonly sermons?: unknown;
  };

  const metadata = typeof raw.metadata === "object" && raw.metadata !== null ? raw.metadata : {};
  const meta = metadata as { title?: unknown; author?: unknown; date_written?: unknown };
  const title = typeof meta.title === "string" ? meta.title : sourceId;
  const author = typeof meta.author === "string" ? meta.author : "Unknown";
  const dateWritten = typeof meta.date_written === "string" ? meta.date_written : "Date not recorded";

  if (!Array.isArray(raw.sermons)) {
    throw new Error(`Sermon archive has no sermons array: ${filePath}`);
  }

  const sermons = raw.sermons.map((record, index) => {
    if (typeof record !== "object" || record === null) {
      throw new Error(`Invalid sermon record at index ${index} in ${filePath}`);
    }
    const sermon = record as RawSermon;
    if (typeof sermon.title !== "string" || sermon.title.trim() === "") {
      throw new Error(`Sermon ${index} is missing a title in ${filePath}`);
    }
    if (typeof sermon.author !== "string" || sermon.author.trim() === "") {
      throw new Error(`Sermon ${index} is missing an author in ${filePath}`);
    }
    if (typeof sermon.date_written !== "string" || sermon.date_written.trim() === "") {
      throw new Error(`Sermon ${index} is missing a date in ${filePath}`);
    }
    if (typeof sermon.text !== "string") {
      throw new Error(`Sermon ${index} is missing text in ${filePath}`);
    }
    if (!Array.isArray(sermon.references) || sermon.references.length === 0) {
      throw new Error(`Sermon ${index} has no references in ${filePath}`);
    }

    const references = sermon.references.map((reference, referenceIndex) => {
      if (typeof reference !== "object" || reference === null) {
        throw new Error(`Invalid sermon reference ${referenceIndex} in ${filePath}`);
      }
      const item = reference as { book?: unknown; chapter?: unknown; verse?: unknown };
      if (typeof item.book !== "string" || item.book.trim() === "") {
        throw new Error(`Sermon reference ${referenceIndex} is missing a book in ${filePath}`);
      }
      if (typeof item.chapter !== "number" || !Number.isInteger(item.chapter)) {
        throw new Error(`Sermon reference ${referenceIndex} has an invalid chapter in ${filePath}`);
      }
      if (typeof item.verse !== "number" || !Number.isInteger(item.verse)) {
        throw new Error(`Sermon reference ${referenceIndex} has an invalid verse in ${filePath}`);
      }
      const book = resolveBook(item.book);
      return {
        bookId: book?.id ?? null,
        bookName: item.book,
        normalizedBookName: normalizeBookName(item.book),
        chapter: item.chapter,
        verse: item.verse,
      };
    });

    return {
      id: makeSermonId(sourceId, sermon, index),
      sourceId,
      title: sermon.title,
      author: sermon.author,
      dateWritten: sermon.date_written,
      text: sermon.text,
      references,
    };
  });

  return { sourceId, title, author, dateWritten, sermons };
}

function resolveBook(name: string): { id: string; name: string } | null {
  const byId = BOOKS_FROM_DOMAIN.find((book) => book.id.toLowerCase() === name.trim().toLowerCase());
  if (byId) return { id: byId.id, name: byId.name };

  const direct = findBookByName(name);
  if (direct) return { id: direct.id, name: direct.name };

  const normalized = normalizeBookName(name);
  const aliasTarget = CROSS_REFERENCE_BOOK_ALIASES[normalized];
  const target = aliasTarget ?? normalized;
  const matches = BOOKS_FROM_DOMAIN.filter((book) => normalizeBookName(book.name).startsWith(target));
  if (matches.length !== 1) return null;
  const match = matches[0];
  if (match === undefined) return null;
  return { id: match.id, name: match.name };
}

function makeSermonId(sourceId: string, sermon: RawSermon, index: number): string {
  const hash = createHash("sha256")
    .update(`${sermon.title}\u0000${sermon.author}\u0000${sermon.date_written}\u0000${sermon.text}`)
    .digest("hex")
    .slice(0, 12);
  return `${sourceId}:${hash}:${index}`;
}

// Imported lazily to avoid a circular type-only import.
import { BOOKS as BOOKS_FROM_DOMAIN, CROSS_REFERENCE_BOOK_ALIASES } from "@ossb/domain";
