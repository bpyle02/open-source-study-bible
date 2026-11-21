import { readJsonFile } from "./gzip.js";
import {
  BOOKS,
  CROSS_REFERENCE_BOOK_ALIASES,
  findBookByName,
  normalizeBookName,
} from "@ossb/domain";

export interface CrossReferenceEndpoint {
  readonly bookId: string;
  readonly chapter: number;
  readonly verse: number;
}

export interface CrossReferenceRange {
  readonly start: CrossReferenceEndpoint;
  readonly end: CrossReferenceEndpoint | null;
}

export interface CrossReferenceRecord {
  readonly source: CrossReferenceEndpoint;
  readonly target: CrossReferenceRange;
  readonly targetLabel: string;
  readonly votes: number;
}

export interface CrossReferenceNote {
  readonly source: CrossReferenceEndpoint;
  readonly text: string;
}

export interface CrossReferenceSource {
  readonly id: string;
  readonly label: string;
  readonly references: readonly CrossReferenceRecord[];
  readonly notes: readonly CrossReferenceNote[];
}

export interface CrossReferenceDiagnostics {
  total: number;
  resolved: number;
  droppedSource: number;
  droppedTargetStart: number;
  droppedTargetEnd: number;
}

export function importCrossReferenceArchive(
  filePath: string,
  diagnostics?: CrossReferenceDiagnostics,
): CrossReferenceSource {
  const raw = readJsonFile(filePath) as {
    readonly source?: unknown;
    readonly name?: unknown;
    readonly title?: unknown;
    readonly label?: unknown;
    readonly references?: unknown;
    readonly cross_references?: unknown;
    readonly entries?: unknown;
    readonly notes?: unknown;
  };

  const sourceName =
    typeof raw.source === "string"
      ? raw.source
      : typeof raw.name === "string"
        ? raw.name
        : typeof raw.title === "string"
          ? raw.title
          : filePath.split(/[\\/]/).pop()?.replace(/\.json\.gz$|\.gz$/, "") ?? "cross-reference";
  const id = sourceName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cross-reference";
  const label = typeof raw.label === "string" ? raw.label : sourceName;

  const referenceList = Array.isArray(raw.references)
    ? raw.references
    : Array.isArray(raw.cross_references)
      ? raw.cross_references
      : Array.isArray(raw.entries)
        ? raw.entries
        : [];

  const references: CrossReferenceRecord[] = [];
  for (const item of referenceList) {
    if (diagnostics) diagnostics.total += 1;
    const parsed = parseReferenceItem(item, diagnostics);
    if (parsed === null) continue;
    references.push(parsed);
    if (diagnostics) diagnostics.resolved += 1;
  }

  const notes = Array.isArray(raw.notes)
    ? raw.notes
        .map((item) => parseNoteItem(item))
        .filter((item): item is CrossReferenceNote => item !== null)
    : [];

  return { id, label, references, notes };
}

function parseReferenceItem(value: unknown, diagnostics?: CrossReferenceDiagnostics): CrossReferenceRecord | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const record = value as {
      readonly source?: unknown;
      readonly source_reference?: unknown;
      readonly target?: unknown;
      readonly target_reference?: unknown;
      readonly votes?: unknown;
      readonly weight?: unknown;
    };
    const sourceValue = typeof record.source === "string" ? record.source : record.source_reference;
    const targetValue = typeof record.target === "string" ? record.target : record.target_reference;
    if (typeof sourceValue !== "string" || typeof targetValue !== "string") return null;
    const votes = typeof record.votes === "number" ? record.votes : typeof record.weight === "number" ? record.weight : 1;
    return buildReference(sourceValue, targetValue, votes, diagnostics);
  }

  if (Array.isArray(value) && value.length >= 2) {
    const [sourceValue, targetValue, votesValue] = value;
    if (typeof sourceValue !== "string" || typeof targetValue !== "string") return null;
    const votes = typeof votesValue === "number" ? votesValue : 1;
    return buildReference(sourceValue, targetValue, votes, diagnostics);
  }

  return null;
}

function parseNoteItem(value: unknown): CrossReferenceNote | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as { readonly source?: unknown; readonly source_reference?: unknown; readonly text?: unknown };
  const sourceValue = typeof record.source === "string" ? record.source : record.source_reference;
  if (typeof sourceValue !== "string" || typeof record.text !== "string") return null;
  const source = parseEndpoint(sourceValue);
  if (source === null) return null;
  return { source, text: record.text };
}

function buildReference(
  sourceValue: string,
  targetValue: string,
  votes: number,
  diagnostics?: CrossReferenceDiagnostics,
): CrossReferenceRecord | null {
  const source = parseEndpoint(sourceValue);
  if (source === null) {
    if (diagnostics) diagnostics.droppedSource += 1;
    return null;
  }

  const [targetStartValue, targetEndValue] = targetValue.split("-", 2);
  const targetStart = parseEndpoint(targetStartValue ?? "");
  if (targetStart === null) {
    if (diagnostics) diagnostics.droppedTargetStart += 1;
    return null;
  }
  const targetEnd = targetEndValue ? parseEndpoint(targetEndValue) : null;
  if (targetEndValue && targetEnd === null) {
    if (diagnostics) diagnostics.droppedTargetEnd += 1;
    return null;
  }

  return {
    source,
    target: { start: targetStart, end: targetEnd },
    targetLabel: formatTargetLabel(targetStart, targetEnd),
    votes,
  };
}

function parseEndpoint(value: string): CrossReferenceEndpoint | null {
  const match = /^(.+)\.(\d+)\.(\d+)$/.exec(value.trim());
  if (match === null) return null;
  const [, bookValue, chapterValue, verseValue] = match;
  if (bookValue === undefined || chapterValue === undefined || verseValue === undefined) return null;
  const book = resolveCrossReferenceBook(bookValue);
  if (book === null) return null;
  const chapter = Number(chapterValue);
  const verse = Number(verseValue);
  if (!Number.isInteger(chapter) || !Number.isInteger(verse)) return null;
  return { bookId: book.id, chapter, verse };
}

export function resolveCrossReferenceBook(value: string): { id: string; name: string } | null {
  const byId = BOOKS.find((book) => book.id.toLowerCase() === value.trim().toLowerCase());
  if (byId) return { id: byId.id, name: byId.name };

  const direct = findBookByName(value);
  if (direct) return { id: direct.id, name: direct.name };

  const normalized = normalizeBookName(value);
  const aliasTarget = CROSS_REFERENCE_BOOK_ALIASES[normalized] ?? normalized;
  const matches = BOOKS.filter((book) => normalizeBookName(book.name).startsWith(aliasTarget));
  if (matches.length !== 1) return null;
  const match = matches[0];
  if (match === undefined) return null;
  return { id: match.id, name: match.name };
}

function formatTargetLabel(start: CrossReferenceEndpoint, end: CrossReferenceEndpoint | null): string {
  if (end === null) return `${start.bookId} ${start.chapter}:${start.verse}`;
  if (start.bookId === end.bookId && start.chapter === end.chapter) {
    return `${start.bookId} ${start.chapter}:${start.verse}–${end.verse}`;
  }
  if (start.bookId === end.bookId) {
    return `${start.bookId} ${start.chapter}:${start.verse}–${end.chapter}:${end.verse}`;
  }
  return `${start.bookId} ${start.chapter}:${start.verse}–${end.bookId} ${end.chapter}:${end.verse}`;
}
