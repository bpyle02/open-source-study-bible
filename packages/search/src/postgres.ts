import type { SearchCursor, SearchDocumentKind, SearchOptions, SearchResult } from "./sqlite.js";
import {
  parsePassageReference,
  parseStrongNumber,
  type PassageReference,
} from "./references.js";

export interface PostgresQueryClient {
  query<Row extends Record<string, unknown>>(
    sql: string,
    values?: unknown[],
  ): Promise<{ readonly rows: readonly Row[] }>;
}

export interface PostgresSearchOptions extends SearchOptions {
  /** PostgreSQL ranks higher scores first; keep the cursor from the same query. */
  readonly after?: SearchCursor;
  readonly afterDocument?: { readonly kind: SearchDocumentKind; readonly documentId: string };
  readonly afterStrong?: StrongSearchCursor;
}

export interface StrongSearchCursor {
  readonly bookId: string;
  readonly chapter: number;
  readonly verse: number;
  readonly position: number;
  readonly datasetId: string;
}

export interface PostgresStrongResult {
  readonly datasetId: string;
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

export interface PostgresPassageResult {
  readonly documentId: string;
  readonly kind: SearchDocumentKind;
  readonly sourceId: string | null;
  readonly title: string | null;
  readonly body: string;
}

export type PostgresRoutedSearchResponse =
  | { readonly type: "lexical"; readonly results: readonly SearchResult[] }
  | { readonly type: "passage"; readonly reference: PassageReference; readonly results: readonly PostgresPassageResult[] }
  | { readonly type: "strong-number"; readonly code: string; readonly results: readonly PostgresStrongResult[] };

/**
 * Commentary tsvectors are usually TOASTed; ranking them all used to detoast
 * tens of thousands of rows on every query. Rank inline vectors exactly and
 * give the large ones a cheap, stable score instead. The same expression is
 * used for ordering and for the cursor so pagination stays consistent.
 */
const LEXICAL_SCORE_SQL = `CASE
      WHEN pg_column_size(d.search_vector) <= 1900
        THEN ts_rank_cd(d.search_vector, parsed.terms, 32)
             + CASE WHEN d.kind = 'bible' THEN 0.05 ELSE 0 END
      ELSE 0.04
    END`;

export async function searchPostgresDocuments(
  client: PostgresQueryClient,
  input: string,
  options: PostgresSearchOptions = {},
): Promise<readonly SearchResult[]> {
  const query = input.trim();
  if (!query) return [];
  const values: unknown[] = [query];
  const filters = [
    "d.search_vector @@ parsed.terms",
    "(d.owner_id IS NULL OR d.owner_id = $2)",
  ];
  values.push(options.ownerId ?? null);
  let parameterIndex = 3;
  if (options.kinds && options.kinds.length > 0) {
    filters.push(`d.kind = ANY($${parameterIndex}::text[])`);
    values.push([...options.kinds]);
    parameterIndex += 1;
  }
  if (options.sourceId !== undefined) {
    filters.push(`d.source_id = $${parameterIndex}`);
    values.push(options.sourceId);
    parameterIndex += 1;
  }
  if (options.after) {
    filters.push(
      `(${LEXICAL_SCORE_SQL} < $${parameterIndex} OR
       (${LEXICAL_SCORE_SQL} = $${parameterIndex} AND d.id > $${parameterIndex + 1}))`,
    );
    values.push(options.after.score, options.after.documentId);
    parameterIndex += 2;
  }
  const limit = clampLimit(options.limit);
  values.push(limit);

  const result = await client.query<{
    document_id: string;
    kind: SearchDocumentKind;
    source_id: string | null;
    title: string | null;
    snippet: string;
    score: number | string;
  }>(
    `WITH parsed AS (
       SELECT websearch_to_tsquery('simple', $1) AS terms
     )
     SELECT d.id AS document_id,
            d.kind,
            d.source_id,
            d.title,
            left(d.body, 320) AS snippet,
            ${LEXICAL_SCORE_SQL} AS score
     FROM search_document AS d
     CROSS JOIN parsed
     WHERE ${filters.join("\n       AND ")}
     ORDER BY score DESC, d.id ASC
     LIMIT $${parameterIndex}`,
    values,
  );
  return result.rows.map((row) => ({
    documentId: row.document_id,
    kind: row.kind,
    sourceId: row.source_id,
    title: row.title,
    // Keep the API shape, but never ship a full document body with search results.
    body: row.snippet,
    // Plain text only; callers must never interpret snippets as HTML.
    snippet: row.snippet,
    score: Number(row.score),
  }));
}

export async function searchPostgresByPassage(
  client: PostgresQueryClient,
  reference: PassageReference,
  options: Pick<PostgresSearchOptions, "kinds" | "sourceId" | "ownerId" | "limit" | "afterDocument"> = {},
): Promise<readonly PostgresPassageResult[]> {
  const values: unknown[] = [
    reference.book.id,
    reference.endChapter,
    reference.endChapter,
    reference.endVerse ?? 2_147_483_647,
    reference.startChapter,
    reference.startChapter,
    reference.startVerse ?? 1,
    options.ownerId ?? null,
  ];
  const predicates = [
    "p.book_id = $1",
    "(p.start_chapter < $2 OR (p.start_chapter = $3 AND p.start_verse <= $4))",
    "(p.end_chapter > $5 OR (p.end_chapter = $6 AND p.end_verse >= $7))",
    "(d.owner_id IS NULL OR d.owner_id = $8)",
  ];
  let index = 9;
  if (options.kinds && options.kinds.length > 0) {
    predicates.push(`d.kind = ANY($${index}::text[])`);
    values.push([...options.kinds]);
    index += 1;
  }
  if (options.sourceId !== undefined) {
    predicates.push(`d.source_id = $${index}`);
    values.push(options.sourceId);
    index += 1;
  }
  if (options.afterDocument) {
    predicates.push(
      `(d.kind > $${index} OR (d.kind = $${index} AND d.id > $${index + 1}))`,
    );
    values.push(options.afterDocument.kind, options.afterDocument.documentId);
    index += 2;
  }
  values.push(clampLimit(options.limit));
  const result = await client.query<{
    document_id: string;
    kind: SearchDocumentKind;
    source_id: string | null;
    title: string | null;
    body: string;
  }>(
    `SELECT DISTINCT d.id AS document_id, d.kind, d.source_id, d.title, d.body
     FROM search_document_passage AS p
     JOIN search_document AS d ON d.id = p.document_id
     WHERE ${predicates.join("\n       AND ")}
     ORDER BY d.kind, d.id
     LIMIT $${index}`,
    values,
  );
  return result.rows.map((row) => ({
    documentId: row.document_id,
    kind: row.kind,
    sourceId: row.source_id,
    title: row.title,
    body: row.body,
  }));
}

export async function searchPostgresStrongNumber(
  client: PostgresQueryClient,
  input: string,
  options: {
    readonly limit?: number;
    readonly datasetId?: string;
    readonly afterStrong?: StrongSearchCursor;
  } = {},
): Promise<readonly PostgresStrongResult[]> {
  const strongNumber = parseStrongNumber(input);
  if (!strongNumber) return [];
  const values: unknown[] = [strongNumber.code];
  let predicate = "s.code = $1";
  if (options.datasetId !== undefined) {
    values.push(options.datasetId);
    predicate += " AND s.dataset_id = $2";
  }
  if (options.afterStrong) {
    const startIndex = values.length + 1;
    predicate +=
      ` AND (w.book_id, w.chapter, w.verse, w.position, s.dataset_id) > ` +
      `($${startIndex}, $${startIndex + 1}, $${startIndex + 2}, $${startIndex + 3}, $${startIndex + 4})`;
    values.push(
      options.afterStrong.bookId,
      options.afterStrong.chapter,
      options.afterStrong.verse,
      options.afterStrong.position,
      options.afterStrong.datasetId,
    );
  }
  values.push(clampLimit(options.limit));
  const result = await client.query<{
    dataset_id: string;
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
  }>(
    `SELECT s.dataset_id, s.code, w.book_id, w.chapter, w.verse, w.position, w.language,
            w.text, w.transliteration, w.parsing, w.parsing_full, w.gloss
     FROM interlinear_word_strong AS s
     JOIN interlinear_word AS w
       USING (dataset_id, book_id, chapter, verse, position)
     WHERE ${predicate}
     ORDER BY w.book_id, w.chapter, w.verse, w.position, s.dataset_id
     LIMIT $${values.length}`,
    values,
  );
  return result.rows.map((row) => ({
    datasetId: row.dataset_id,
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

export async function searchPostgresQuery(
  client: PostgresQueryClient,
  input: string,
  options: PostgresSearchOptions = {},
): Promise<PostgresRoutedSearchResponse> {
  const passage = parsePassageReference(input);
  if (passage) {
    return {
      type: "passage",
      reference: passage,
      results: await searchPostgresByPassage(client, passage, options),
    };
  }
  const strongNumber = parseStrongNumber(input);
  if (strongNumber) {
    return {
      type: "strong-number",
      code: strongNumber.code,
      results: await searchPostgresStrongNumber(client, strongNumber.code, {
        ...(options.limit !== undefined ? { limit: options.limit } : {}),
        ...(options.sourceId ? { datasetId: options.sourceId } : {}),
        ...(options.afterStrong ? { afterStrong: options.afterStrong } : {}),
      }),
    };
  }
  return { type: "lexical", results: await searchPostgresDocuments(client, input, options) };
}

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 20;
  return Math.max(1, Math.min(101, Math.trunc(value)));
}
