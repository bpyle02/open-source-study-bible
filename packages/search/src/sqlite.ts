import type { DatabaseSync } from "node:sqlite";
import { BOOKS } from "@ossb/domain";
import { parsePassageReference, parseStrongNumber, type PassageReference } from "./references.js";

export type SearchDocumentKind =
  | "bible"
  | "commentary"
  | "sermon"
  | "footnote"
  | "cross-reference"
  | "interlinear"
  | "book-introduction"
  | "user-content";

export interface SearchCursor {
  /** SQLite BM25 rank; smaller scores are more relevant. */
  readonly score: number;
  readonly documentId: string;
}

export interface SearchOptions {
  readonly kinds?: readonly SearchDocumentKind[];
  readonly sourceId?: string;
  /** Private documents are only visible when the matching owner is specified. */
  readonly ownerId?: string;
  readonly limit?: number;
  readonly after?: SearchCursor;
}

export interface SearchResult {
  readonly documentId: string;
  readonly kind: SearchDocumentKind;
  readonly sourceId: string | null;
  readonly title: string | null;
  readonly body: string;
  readonly snippet: string;
  readonly score: number;
}

export interface SearchDocumentInput {
  readonly id: string;
  readonly kind: SearchDocumentKind;
  readonly sourceId: string | null;
  readonly ownerId: string | null;
  readonly title: string | null;
  readonly body: string;
  readonly language?: string;
  readonly contentHash: string;
  readonly sourceVersion: string;
  readonly passages?: readonly {
    readonly bookId: string;
    readonly startChapter: number;
    readonly startVerse: number;
    readonly endChapter: number;
    readonly endVerse: number;
  }[];
}

export interface InterlinearIndexWord {
  readonly pos: number | null;
  readonly language: string | null;
  readonly text: string;
  readonly transliteration: string | null;
  readonly parsing: string | null;
  readonly parsingFull: string | null;
  readonly strongs: string | null;
  readonly gloss: string | null;
}

export interface InterlinearIndexVerse {
  readonly bookId: string;
  readonly chapter: number;
  readonly verse: number;
  readonly words: readonly InterlinearIndexWord[];
}

export interface CrossReferenceIndexRecord {
  readonly source: { readonly bookId: string; readonly chapter: number; readonly verse: number };
  readonly target: {
    readonly start: { readonly bookId: string; readonly chapter: number; readonly verse: number };
    readonly end: { readonly bookId: string; readonly chapter: number; readonly verse: number } | null;
  };
  readonly targetLabel: string;
  readonly votes: number;
}

export interface CrossReferenceSearchResult extends CrossReferenceIndexRecord {
  readonly sourceId: string;
}

export interface StrongSearchResult {
  readonly code: string;
  readonly bookId: string;
  readonly chapter: number;
  readonly verse: number;
  readonly position: number;
  readonly language: string | null;
  readonly text: string;
  readonly transliteration: string | null;
  readonly parsing: string | null;
  readonly parsingFull: string | null;
  readonly gloss: string | null;
}

export interface PassageSearchResult {
  readonly documentId: string;
  readonly kind: SearchDocumentKind;
  readonly sourceId: string | null;
  readonly title: string | null;
  readonly body: string;
}

export function indexSearchDocuments(
  database: DatabaseSync,
  documents: readonly SearchDocumentInput[],
): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    const insertDocument = database.prepare(
      `INSERT INTO search_document
        (id, kind, source_id, owner_id, title, body, language, content_hash, source_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertPassage = database.prepare(
      `INSERT INTO search_document_passage
        (document_id, book_id, start_chapter, start_verse, end_chapter, end_verse)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const document of documents) {
      if (document.ownerId === null && document.kind === "user-content") {
        throw new Error(`Private user content must be owner-scoped: ${document.id}`);
      }
      insertDocument.run(
        document.id,
        document.kind,
        document.sourceId,
        document.ownerId,
        document.title,
        document.body,
        document.language ?? "en",
        document.contentHash,
        document.sourceVersion,
      );
      for (const passage of document.passages ?? []) {
        if (
          !Number.isInteger(passage.startChapter) ||
          passage.startChapter < 1 ||
          !Number.isInteger(passage.startVerse) ||
          passage.startVerse < 1 ||
          !Number.isInteger(passage.endChapter) ||
          passage.endChapter < passage.startChapter ||
          !Number.isInteger(passage.endVerse) ||
          passage.endVerse < 1 ||
          (passage.endChapter === passage.startChapter && passage.endVerse < passage.startVerse)
        ) {
          throw new Error(
            `Invalid passage range on search document ${document.id}: ` +
            `${passage.startChapter}:${passage.startVerse}-${passage.endChapter}:${passage.endVerse}.`,
          );
        }
        insertPassage.run(
          document.id,
          passage.bookId,
          passage.startChapter,
          passage.startVerse,
          passage.endChapter,
          passage.endVerse,
        );
      }
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export type RoutedSearchResponse =
  | { readonly type: "lexical"; readonly results: readonly SearchResult[]; readonly correctedQuery?: string }
  | { readonly type: "passage"; readonly reference: PassageReference; readonly results: readonly PassageSearchResult[] }
  | { readonly type: "strong-number"; readonly code: string; readonly results: readonly StrongSearchResult[] };

const MAX_PAGE_SIZE = 100;
const RANK = "bm25(search_document_fts, 0, 0, 5.0, 1.0)";

export function toFtsQuery(input: string): string {
  const query = input.trim();
  if (!query) return "";

  const quoted = query.match(/^"([\s\S]+)"$/);
  if (quoted) {
    const phrase = quoted[1]!.trim();
    return phrase ? `"${phrase.replace(/"/g, '""')}"` : "";
  }

  const tokens = query.match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(" AND ");
}

export function searchDocuments(
  database: DatabaseSync,
  input: string,
  options: SearchOptions = {},
): readonly SearchResult[] {
  const matchQuery = toFtsQuery(input);
  if (!matchQuery) return [];

  const clauses = [
    "search_document_fts MATCH ?",
    "(d.owner_id IS NULL OR d.owner_id = ?)",
  ];
  const parameters: (string | number)[] = [matchQuery, options.ownerId ?? ""];

  if (options.kinds && options.kinds.length > 0) {
    clauses.push(`d.kind IN (${options.kinds.map(() => "?").join(", ")})`);
    parameters.push(...options.kinds);
  }
  if (options.sourceId !== undefined) {
    clauses.push("d.source_id = ?");
    parameters.push(options.sourceId);
  }
  if (options.after) {
    clauses.push(`(${RANK} > ? OR (${RANK} = ? AND d.id > ?))`);
    parameters.push(options.after.score, options.after.score, options.after.documentId);
  }

  const limit = clampLimit(options.limit);
  parameters.push(limit);
  const rows = database
    .prepare(
      `SELECT
         d.id AS document_id,
         d.kind AS kind,
         d.source_id AS source_id,
         d.title AS title,
         d.body AS body,
         snippet(search_document_fts, 3, '', '', ' … ', 24) AS snippet,
         ${RANK} AS score
       FROM search_document_fts
       JOIN search_document AS d ON d.rowid = search_document_fts.rowid
       WHERE ${clauses.join("\n         AND ")}
       ORDER BY score ASC, d.id ASC
       LIMIT ?`,
    )
    .all(...parameters) as unknown as readonly {
    document_id: string;
    kind: SearchDocumentKind;
    source_id: string | null;
    title: string | null;
    body: string;
    snippet: string;
    score: number;
  }[];

  return rows.map((row) => ({
    documentId: row.document_id,
    kind: row.kind,
    sourceId: row.source_id,
    title: row.title,
    body: row.body,
    // FTS snippets are plain text. Do not render them as HTML.
    snippet: row.snippet,
    score: row.score,
  }));
}

export function searchByPassage(
  database: DatabaseSync,
  reference: PassageReference,
  options: Pick<SearchOptions, "kinds" | "sourceId" | "ownerId" | "limit"> = {},
): readonly PassageSearchResult[] {
  const startVerse = reference.startVerse ?? 1;
  const endVerse = reference.endVerse ?? Number.MAX_SAFE_INTEGER;
  const clauses = [
    "(d.owner_id IS NULL OR d.owner_id = ?)",
    `(
      p.start_chapter < ? OR
      (p.start_chapter = ? AND p.start_verse <= ?)
    )`,
    `(
      p.end_chapter > ? OR
      (p.end_chapter = ? AND p.end_verse >= ?)
    )`,
  ];
  const parameters: (string | number)[] = [
    options.ownerId ?? "",
    reference.endChapter,
    reference.endChapter,
    endVerse,
    reference.startChapter,
    reference.startChapter,
    startVerse,
  ];
  if (options.kinds && options.kinds.length > 0) {
    clauses.push(`d.kind IN (${options.kinds.map(() => "?").join(", ")})`);
    parameters.push(...options.kinds);
  }
  if (options.sourceId !== undefined) {
    clauses.push("d.source_id = ?");
    parameters.push(options.sourceId);
  }
  parameters.push(clampLimit(options.limit));

  const rows = database
    .prepare(
      `SELECT DISTINCT d.id AS document_id, d.kind, d.source_id, d.title, d.body
       FROM search_document_passage AS p
       JOIN search_document AS d ON d.id = p.document_id
       WHERE p.book_id = ? AND ${clauses.join("\n         AND ")}
       ORDER BY d.kind, d.id
       LIMIT ?`,
    )
    .all(reference.book.id, ...parameters) as unknown as readonly {
    document_id: string;
    kind: SearchDocumentKind;
    source_id: string | null;
    title: string | null;
    body: string;
  }[];
  return rows.map((row) => ({
    documentId: row.document_id,
    kind: row.kind,
    sourceId: row.source_id,
    title: row.title,
    body: row.body,
  }));
}

export function indexInterlinearVerses(
  database: DatabaseSync,
  datasetId: string,
  verses: readonly InterlinearIndexVerse[],
): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    database.prepare("DELETE FROM interlinear_word WHERE dataset_id = ?").run(datasetId);
    const insertWord = database.prepare(
      `INSERT INTO interlinear_word
        (dataset_id, book_id, chapter, verse, position, language, text, transliteration, parsing, parsing_full, gloss)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertStrong = database.prepare(
      `INSERT OR IGNORE INTO interlinear_word_strong
        (dataset_id, book_id, chapter, verse, position, code)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const verse of verses) {
      for (const [index, word] of verse.words.entries()) {
        const position = word.pos ?? index + 1;
        insertWord.run(
          datasetId,
          verse.bookId,
          verse.chapter,
          verse.verse,
          position,
          word.language,
          word.text,
          word.transliteration,
          word.parsing,
          word.parsingFull,
          word.gloss,
        );
        for (const code of normalizeStrongCodes(word.strongs)) {
          insertStrong.run(datasetId, verse.bookId, verse.chapter, verse.verse, position, code);
        }
      }
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function indexCrossReferences(
  database: DatabaseSync,
  sourceId: string,
  references: readonly CrossReferenceIndexRecord[],
): void {
  database.exec("BEGIN IMMEDIATE");
  try {
    database.prepare("DELETE FROM cross_references WHERE source_id = ?").run(sourceId);
    const insert = database.prepare(
      `INSERT INTO cross_references (
         id, source_id, source_book_id, source_chapter, source_verse,
         target_book_id, target_chapter, target_verse,
         target_end_book_id, target_end_chapter, target_end_verse,
         target_label, votes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    references.forEach((reference, index) => {
      const { source, target } = reference;
      insert.run(
        `${sourceId}:${source.bookId}:${source.chapter}:${source.verse}:${index}`,
        sourceId,
        source.bookId,
        source.chapter,
        source.verse,
        target.start.bookId,
        target.start.chapter,
        target.start.verse,
        target.end?.bookId ?? null,
        target.end?.chapter ?? null,
        target.end?.verse ?? null,
        reference.targetLabel,
        Number.isFinite(reference.votes) ? reference.votes : 1,
      );
    });
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function searchCrossReferences(
  database: DatabaseSync,
  bookId: string,
  chapter: number,
  verse?: number,
  sourceId?: string,
  limit = MAX_PAGE_SIZE,
): readonly CrossReferenceSearchResult[] {
  const predicates = ["source_book_id = ?", "source_chapter = ?"];
  const parameters: (string | number)[] = [bookId, chapter];
  if (verse !== undefined) {
    predicates.push("source_verse = ?");
    parameters.push(verse);
  }
  if (sourceId !== undefined) {
    predicates.push("source_id = ?");
    parameters.push(sourceId);
  }
  parameters.push(clampLimit(limit));
  const rows = database
    .prepare(
      `SELECT id, source_id, source_book_id, source_chapter, source_verse,
              target_book_id, target_chapter, target_verse,
              target_end_book_id, target_end_chapter, target_end_verse,
              target_label, votes
       FROM cross_references
       WHERE ${predicates.join(" AND ")}
       ORDER BY source_verse, votes DESC, target_label, source_id
       LIMIT ?`,
    )
    .all(...parameters) as unknown as readonly {
    id: string;
    source_id: string;
    source_book_id: string;
    source_chapter: number;
    source_verse: number;
    target_book_id: string;
    target_chapter: number;
    target_verse: number;
    target_end_book_id: string | null;
    target_end_chapter: number | null;
    target_end_verse: number | null;
    target_label: string;
    votes: number;
  }[];
  return rows.map((row) => ({
    sourceId: row.source_id,
    source: { bookId: row.source_book_id, chapter: row.source_chapter, verse: row.source_verse },
    target: {
      start: { bookId: row.target_book_id, chapter: row.target_chapter, verse: row.target_verse },
      end: row.target_end_book_id === null || row.target_end_chapter === null || row.target_end_verse === null
        ? null
        : { bookId: row.target_end_book_id, chapter: row.target_end_chapter, verse: row.target_end_verse },
    },
    targetLabel: row.target_label,
    votes: row.votes,
  }));
}

export function searchStrongNumber(
  database: DatabaseSync,
  input: string,
  options: { readonly limit?: number; readonly datasetId?: string } = {},
): readonly StrongSearchResult[] {
  const parsed = parseStrongNumber(input);
  if (!parsed) return [];
  const clauses = ["s.code = ?"];
  const parameters: (string | number)[] = [parsed.code];
  if (options.datasetId !== undefined) {
    clauses.push("s.dataset_id = ?");
    parameters.push(options.datasetId);
  }
  parameters.push(clampLimit(options.limit));
  const bookOrder = BOOKS.map((book, index) => `WHEN '${book.id}' THEN ${index}`).join(" ");
  const rows = database
    .prepare(
      `SELECT s.code, w.book_id, w.chapter, w.verse, w.position, w.language,
              w.text, w.transliteration, w.parsing, w.parsing_full, w.gloss
       FROM interlinear_word_strong AS s
       JOIN interlinear_word AS w
         ON w.dataset_id = s.dataset_id
        AND w.book_id = s.book_id
        AND w.chapter = s.chapter
        AND w.verse = s.verse
        AND w.position = s.position
       WHERE ${clauses.join(" AND ")}
       ORDER BY CASE w.book_id ${bookOrder} ELSE 999 END,
                w.chapter, w.verse, w.position, s.dataset_id
       LIMIT ?`,
    )
    .all(...parameters) as unknown as readonly {
    code: string;
    book_id: string;
    chapter: number;
    verse: number;
    position: number;
    language: string | null;
    text: string;
    transliteration: string | null;
    parsing: string | null;
    parsing_full: string | null;
    gloss: string | null;
  }[];
  return rows.map((row) => ({
    code: row.code,
    bookId: row.book_id,
    chapter: row.chapter,
    verse: row.verse,
    position: row.position,
    language: row.language,
    text: row.text,
    transliteration: row.transliteration,
    parsing: row.parsing,
    parsingFull: row.parsing_full,
    gloss: row.gloss,
  }));
}

export function searchQuery(
  database: DatabaseSync,
  input: string,
  options: SearchOptions = {},
): RoutedSearchResponse {
  const passage = parsePassageReference(input);
  if (passage) {
    return { type: "passage", reference: passage, results: searchByPassage(database, passage, options) };
  }
  const strongNumber = parseStrongNumber(input);
  if (strongNumber) {
    return {
      type: "strong-number",
      code: strongNumber.code,
      results: searchStrongNumber(database, strongNumber.code, options),
    };
  }
  const lexical = searchWithTypoFallback(database, input, options);
  return lexical.correctedQuery
    ? { type: "lexical", results: lexical.results, correctedQuery: lexical.correctedQuery }
    : { type: "lexical", results: lexical.results };
}

export function searchWithTypoFallback(
  database: DatabaseSync,
  input: string,
  options: SearchOptions = {},
): { readonly results: readonly SearchResult[]; readonly correctedQuery?: string } {
  const exactResults = searchDocuments(database, input, options);
  if (exactResults.length > 0 || /^".*"$/.test(input.trim())) return { results: exactResults };

  const tokens = input.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (tokens.length === 0) return { results: [] };
  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
    const token = tokens[tokenIndex]!;
    if ([...token].length < 4) continue;
    for (const candidate of similarTerms(database, token)) {
      const correctedTokens = [...tokens];
      correctedTokens[tokenIndex] = candidate;
      const correctedQuery = correctedTokens.join(" ");
      const results = searchDocuments(database, correctedQuery, options);
      if (results.length > 0) return { results, correctedQuery };
    }
  }
  return { results: [] };
}

function similarTerms(database: DatabaseSync, input: string): readonly string[] {
  const firstCharacter = [...input.toLocaleLowerCase()][0];
  if (!firstCharacter) return [];
  // Keep this conservative and bounded: suggestions share the initial
  // character and differ by at most one edit (including adjacent transposition).
  const candidates = database
    .prepare(
      `SELECT term, doc
       FROM search_document_vocab
       WHERE term GLOB ?
         AND length(term) BETWEEN ? AND ?
       LIMIT 5000`,
    )
    .all(
      `${escapeGlob(firstCharacter)}*`,
      Math.max(1, [...input].length - 1),
      [...input].length + 1,
    ) as unknown as readonly { term: string; doc: number }[];
  return candidates
    .filter((candidate) => editDistanceAtMostOne(input.toLocaleLowerCase(), candidate.term) <= 1)
    .sort((left, right) => right.doc - left.doc || left.term.localeCompare(right.term))
    .slice(0, 5)
    .map((candidate) => candidate.term);
}

function editDistanceAtMostOne(left: string, right: string): number {
  const a = [...left];
  const b = [...right];
  if (Math.abs(a.length - b.length) > 1) return 2;
  let leftIndex = 0;
  let rightIndex = 0;
  let edits = 0;
  while (leftIndex < a.length && rightIndex < b.length) {
    if (a[leftIndex] === b[rightIndex]) {
      leftIndex += 1;
      rightIndex += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return edits;
    if (
      leftIndex + 1 < a.length &&
      rightIndex + 1 < b.length &&
      a[leftIndex] === b[rightIndex + 1] &&
      a[leftIndex + 1] === b[rightIndex]
    ) {
      leftIndex += 2;
      rightIndex += 2;
    } else if (a.length > b.length) {
      leftIndex += 1;
    } else if (b.length > a.length) {
      rightIndex += 1;
    } else {
      leftIndex += 1;
      rightIndex += 1;
    }
  }
  if (leftIndex < a.length || rightIndex < b.length) edits += 1;
  return edits;
}

function escapeGlob(value: string): string {
  return value.replace(/[*?[\]]/g, "[$&]");
}

function normalizeStrongCodes(value: string | null): readonly string[] {
  if (!value) return [];
  const codes = value.match(/[HG]\s*0*\d+/gi) ?? [];
  return [...new Set(codes
    .map((code) => parseStrongNumber(code)?.code)
    .filter((code): code is string => code !== undefined))];
}

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 20;
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.trunc(value)));
}
