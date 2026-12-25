import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool } from "pg";
import {
  parsePassageReference,
  parseStrongNumber,
  searchPostgresQuery,
  type PostgresQueryClient,
  type PostgresSearchOptions,
  type SearchDocumentKind,
} from "@ossb/search";
import {
  inspectEswordModule,
  InvalidModuleNameError,
  listEswordModules,
} from "./eswordModules.js";

export interface ApiDependencies {
  readonly database: PostgresQueryClient;
  readonly eswordDirectory?: string;
}

interface PassageParams {
  readonly translationId: string;
  readonly bookId: string;
  readonly chapter: string;
}

interface ChapterParams {
  readonly bookId: string;
  readonly chapter: string;
}

interface SearchQuery {
  readonly q?: string;
  readonly kind?: string | readonly string[];
  readonly sourceId?: string;
  readonly limit?: string;
  readonly after?: string;
}

/**
 * Hosted releases expose only public sources. A bundle imported with
 * `api:import-local-bundle` is explicitly marked `distribution = 'local'` in
 * `library_release`, so a local reader can also show local-only/unresolved
 * sources. Private sources are never imported.
 */
const SERVED_SOURCE_SCOPE = `(s.release_scope = 'public' OR EXISTS (
  SELECT 1 FROM active_library AS active
  JOIN library_release AS release ON release.bundle_id = active.bundle_id
  WHERE active.singleton = TRUE AND release.distribution = 'local'
))`;

interface PassageVerse {
  readonly number: number;
}

interface PassageBlock {
  readonly type: "heading" | "paragraph";
  readonly text?: string;
  readonly verses?: readonly PassageVerse[];
}

interface PassagePayload {
  readonly blocks?: readonly PassageBlock[];
  readonly [key: string]: unknown;
}

const SEARCH_KINDS = new Set([
  "bible",
  "commentary",
  "sermon",
  "footnote",
  "cross-reference",
  "interlinear",
  "book-introduction",
]);

export function postgresPoolAdapter(pool: Pool): PostgresQueryClient {
  return {
    async query<Row extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
      const result = await pool.query(sql, values);
      return { rows: result.rows as readonly Row[] };
    },
  };
}

export function buildApiServer(dependencies: ApiDependencies): FastifyInstance {
  const app = Fastify({
    logger: {
      serializers: {
        req(request) {
          // Never log raw query parameters; they may contain sensitive search text.
          return { method: request.method, route: request.routeOptions?.url };
        },
      },
    },
    bodyLimit: 64 * 1024,
  });
  const database = dependencies.database;
  const eswordDirectory = dependencies.eswordDirectory
    ?? process.env.OSSB_ESWORD_DIR
    ?? path.resolve(process.cwd(), "esword");

  app.setErrorHandler((error, request, reply) => {
    const code = (error as { code?: string }).code;
    const aggregateCodes = (error as { errors?: Array<{ code?: string }> }).errors?.map((entry) => entry.code) ?? [];
    if (code === "42P01") {
      return reply.code(503).send({
        error:
          "Database schema is missing. Build and activate a public bundle, then run `npm run api:import-bundle` against the configured DATABASE_URL.",
      });
    }
    if (code === "ECONNREFUSED" || aggregateCodes.includes("ECONNREFUSED")) {
      return reply.code(503).send({
        error: "Database connection refused. Check DATABASE_URL and make sure PostgreSQL is running.",
      });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "Internal server error." });
  });

  app.get("/health", async (_request, reply) => {
    try {
      await database.query("SELECT 1");
      const result = await database.query<{ bundle_id: string }>(
        "SELECT bundle_id FROM active_library WHERE singleton = TRUE",
      );
      return { status: "ok", activeBundleId: result.rows[0]?.bundle_id ?? null };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  app.get("/api/v1/library", async (_request, reply) => {
    const release = await database.query<{
      bundle_id: string;
      bundle_schema_version: number;
      activated_at: Date | string;
      source_count: number;
    }>(
      `SELECT r.bundle_id, r.bundle_schema_version, s.activated_at, r.source_count
       FROM active_library AS s
       JOIN library_release AS r ON r.bundle_id = s.bundle_id
       WHERE s.singleton = TRUE`,
    );
    const active = release.rows[0];
    if (!active) return reply.code(503).send({ error: "No library bundle is active." });
    const sources = await database.query(
      `SELECT id, kind, title, author, source_version, license_status,
              release_scope, provenance, license_url, attribution
       FROM library_source AS s
       WHERE ${SERVED_SOURCE_SCOPE}
       ORDER BY kind, title, id`,
    );
    const translations = await database.query(
      `SELECT translation_id AS id, title
       FROM bible_translation
       ORDER BY translation_id`,
    );
    return { ...active, sources: sources.rows, translations: translations.rows };
  });

  app.get("/api/v1/sources", async () => {
    const result = await database.query(
      `SELECT id, kind, title, author, source_version, license_status,
              release_scope, provenance, license_url, attribution
       FROM library_source AS s
       WHERE ${SERVED_SOURCE_SCOPE}
       ORDER BY kind, title, id`,
    );
    return { sources: result.rows };
  });

  app.get("/api/v1/modules", async () => {
    return listEswordModules(eswordDirectory, database, SERVED_SOURCE_SCOPE);
  });

  app.get<{ Params: { fileName: string } }>("/api/v1/modules/:fileName", async (request, reply) => {
    try {
      const detail = await inspectEswordModule(
        eswordDirectory,
        request.params.fileName,
        database,
        SERVED_SOURCE_SCOPE,
      );
      if (!detail) return reply.code(404).send({ error: "Module not found." });
      return detail;
    } catch (error) {
      if (error instanceof InvalidModuleNameError) {
        return reply.code(400).send({ error: error.message });
      }
      throw error;
    }
  });

  app.get<{ Params: { code: string } }>("/api/v1/lexicon/:code", async (request, reply) => {
    const code = request.params.code.trim().toUpperCase();
    if (!/^[HG]\d+$/.test(code)) {
      return reply.code(400).send({ error: "code must be a Strong's or morphology number such as H7225 or G3056." });
    }
    const result = await database.query(
      `SELECT l.source_id, s.title, l.code, l.definition
       FROM lexicon_entry AS l
       JOIN library_source AS s ON s.id = l.source_id
       WHERE l.code = $1 AND ${SERVED_SOURCE_SCOPE}
       ORDER BY s.title, l.source_id`,
      [code],
    );
    // New lexicon modules are imported at runtime; never let a browser or
    // proxy serve an old "no definition" answer.
    reply.header("Cache-Control", "no-store");
    return { code, entries: result.rows };
  });

  app.get<{ Params: { translationId: string } }>(
    "/api/v1/bibles/:translationId/books",
    async (request) => {
      const translationId = request.params.translationId.toUpperCase();
      const result = await database.query(
        `SELECT b.book_id AS id, b.name, b.order_index,
                array_agg(c.chapter ORDER BY c.chapter) AS chapters
         FROM bible_book AS b
         JOIN bible_chapter AS c
           ON c.translation_id = b.translation_id AND c.book_id = b.book_id
         JOIN bible_translation AS t ON t.translation_id = b.translation_id
         JOIN library_source AS s ON s.id = t.source_id
         WHERE b.translation_id = $1
           AND ${SERVED_SOURCE_SCOPE}
         GROUP BY b.translation_id, b.book_id, b.name, b.order_index
         ORDER BY b.order_index`,
        [translationId],
      );
      return { translationId, books: result.rows };
    },
  );

  app.get<{ Params: PassageParams }>(
    "/api/v1/bibles/:translationId/:bookId/:chapter",
    async (request, reply) => {
      const chapter = positiveInteger(request.params.chapter);
      if (chapter === null) return reply.code(400).send({ error: "chapter must be a positive integer." });
      const translationId = request.params.translationId.toUpperCase();
      const bookId = request.params.bookId.toUpperCase();
      const result = await database.query<{
        translation_id: string;
        book_id: string;
        chapter: number;
        title: string;
        payload: unknown;
        source_id: string;
        license_status: string;
        license_url: string | null;
        attribution: string | null;
      }>(
        `SELECT c.translation_id, c.book_id, c.chapter, c.title, c.payload,
                t.source_id, s.license_status, s.license_url, s.attribution
         FROM bible_chapter AS c
         JOIN bible_translation AS t ON t.translation_id = c.translation_id
         JOIN library_source AS s ON s.id = t.source_id
         WHERE c.translation_id = $1 AND c.book_id = $2 AND c.chapter = $3
           AND ${SERVED_SOURCE_SCOPE}`,
        [translationId, bookId, chapter],
      );
      const row = result.rows[0];
      if (!row) return reply.code(404).send({ error: "Passage not found." });

      // Shared section headings (e-Sword headings.en) fill in Bibles whose
      // own modules do not contain headings.
      const headings = await database.query<{ verse: number; title: string }>(
        `SELECT h.verse, h.title
         FROM section_heading AS h
         JOIN library_source AS s ON s.id = h.source_id
         WHERE h.book_id = $1 AND h.chapter = $2 AND ${SERVED_SOURCE_SCOPE}
         ORDER BY h.verse, h.title`,
        [bookId, chapter],
      );
      return {
        ...row,
        payload: mergeSectionHeadings(row.payload as PassagePayload, headings.rows),
      };
    },
  );

  app.get<{ Params: ChapterParams }>(
    "/api/v1/commentaries/:bookId/:chapter",
    async (request, reply) => {
      const chapter = positiveInteger(request.params.chapter);
      if (chapter === null) return reply.code(400).send({ error: "chapter must be a positive integer." });
      const bookId = request.params.bookId.toUpperCase();
      const result = await database.query(
        `SELECT c.source_id, s.title, s.author, c.book_id, c.chapter, c.payload,
                s.license_status, s.attribution
         FROM commentary_chapter AS c
         JOIN library_source AS s ON s.id = c.source_id
         WHERE c.book_id = $1 AND c.chapter = $2 AND ${SERVED_SOURCE_SCOPE}
         ORDER BY s.title, c.source_id`,
        [bookId, chapter],
      );
      return { bookId, chapter, commentaries: result.rows };
    },
  );

  app.get<{ Params: { bookId: string } }>(
    "/api/v1/introductions/:bookId",
    async (request) => {
      const bookId = request.params.bookId.toUpperCase();
      const result = await database.query(
        `SELECT i.source_id, s.title, s.author, i.book_id, i.body,
                s.license_status, s.attribution
         FROM book_introduction AS i
         JOIN library_source AS s ON s.id = i.source_id
         WHERE i.book_id = $1 AND ${SERVED_SOURCE_SCOPE}
         ORDER BY s.title, i.source_id`,
        [bookId],
      );
      return { bookId, introductions: result.rows };
    },
  );

  app.get<{ Params: PassageParams }>(
    "/api/v1/footnotes/:translationId/:bookId/:chapter",
    async (request, reply) => {
      const chapter = positiveInteger(request.params.chapter);
      if (chapter === null) return reply.code(400).send({ error: "chapter must be a positive integer." });
      const result = await database.query(
        `SELECT f.id, f.translation_id, f.book_id, f.chapter, f.note_id,
                f.caller, f.body, f.reference_chapter, f.reference_verse,
                s.attribution
         FROM footnote AS f
         JOIN library_source AS s ON s.id = f.source_id
         WHERE f.translation_id = $1 AND f.book_id = $2 AND f.chapter = $3
           AND ${SERVED_SOURCE_SCOPE}
         ORDER BY f.note_id NULLS LAST, f.id`,
        [request.params.translationId.toUpperCase(), request.params.bookId.toUpperCase(), chapter],
      );
      return {
        translationId: request.params.translationId.toUpperCase(),
        bookId: request.params.bookId.toUpperCase(),
        chapter,
        footnotes: result.rows,
      };
    },
  );

  app.get<{ Params: ChapterParams }>(
    "/api/v1/cross-reference-notes/:bookId/:chapter",
    async (request, reply) => {
      const chapter = positiveInteger(request.params.chapter);
      if (chapter === null) return reply.code(400).send({ error: "chapter must be a positive integer." });
      const result = await database.query(
        `SELECT d.id, d.source_id, d.title, d.body, p.start_verse AS verse,
                s.attribution
         FROM search_document AS d
         JOIN search_document_passage AS p ON p.document_id = d.id
         JOIN library_source AS s ON s.id = d.source_id
         WHERE d.kind = 'cross-reference'
           AND d.id LIKE 'cross-reference-note:%'
           AND p.book_id = $1 AND p.start_chapter = $2
           AND ${SERVED_SOURCE_SCOPE}
         ORDER BY p.start_verse, s.title, d.id
         LIMIT 1000`,
        [request.params.bookId.toUpperCase(), chapter],
      );
      return { bookId: request.params.bookId.toUpperCase(), chapter, notes: result.rows };
    },
  );

  app.get<{
    Params: ChapterParams;
    Querystring: { verse?: string; sourceId?: string; limit?: string; after?: string };
  }>(
    "/api/v1/cross-references/:bookId/:chapter",
    async (request, reply) => {
      const chapter = positiveInteger(request.params.chapter);
      const verse = request.query.verse === undefined ? null : positiveInteger(request.query.verse);
      if (chapter === null || (request.query.verse !== undefined && verse === null)) {
        return reply.code(400).send({ error: "chapter and verse must be positive integers." });
      }
      const limit = request.query.limit === undefined ? 100 : positiveInteger(request.query.limit);
      if (limit === null || limit > 1000) {
        return reply.code(400).send({ error: "limit must be between 1 and 1000." });
      }
      const values: unknown[] = [request.params.bookId.toUpperCase(), chapter];
      const filters = ["r.source_book_id = $1", "r.source_chapter = $2", SERVED_SOURCE_SCOPE];
      if (verse !== null) {
        values.push(verse);
        filters.push(`r.source_verse = $${values.length}`);
      }
      if (request.query.sourceId !== undefined) {
        values.push(request.query.sourceId);
        filters.push(`r.source_id = $${values.length}`);
      }
      if (request.query.after !== undefined) {
        const cursor = parseReferenceCursor(request.query.after);
        if (!cursor) return reply.code(400).send({ error: "after is not a valid reference cursor." });
        const first = values.length + 1;
        values.push(cursor.sourceVerse, cursor.votes, cursor.targetLabel, cursor.sourceId, cursor.id);
        filters.push(
          `(r.source_verse > $${first}
            OR (r.source_verse = $${first} AND r.votes < $${first + 1})
            OR (r.source_verse = $${first} AND r.votes = $${first + 1} AND r.target_label > $${first + 2})
            OR (r.source_verse = $${first} AND r.votes = $${first + 1} AND r.target_label = $${first + 2} AND r.source_id > $${first + 3})
            OR (r.source_verse = $${first} AND r.votes = $${first + 1} AND r.target_label = $${first + 2} AND r.source_id = $${first + 3} AND r.id > $${first + 4}))`,
        );
      }
      values.push(limit + 1);
      const limitParam = values.length;
      const result = await database.query(
        `SELECT r.id, r.source_id, r.source_book_id, r.source_chapter, r.source_verse,
                r.target_book_id, r.target_chapter, r.target_verse,
                r.target_end_book_id, r.target_end_chapter, r.target_end_verse,
                r.target_label, r.votes, s.title AS source_title, s.attribution
         FROM cross_references AS r
         JOIN library_source AS s ON s.id = r.source_id
         WHERE ${filters.join(" AND ")}
         ORDER BY r.source_verse, r.votes DESC, r.target_label, r.source_id, r.id
         LIMIT $${limitParam}`,
        values,
      );
      const hasMore = result.rows.length > limit;
      const references = result.rows.slice(0, limit);
      const last = references.at(-1) as {
        source_verse: number;
        votes: number;
        target_label: string;
        source_id: string;
        id: string;
      } | undefined;
      const next = hasMore && last
        ? encodeReferenceCursor(last)
        : null;
      return { bookId: request.params.bookId.toUpperCase(), chapter, references, next };
    },
  );

  app.get<{
    Params: { bookId: string; chapter: string; verse: string };
  }>("/api/v1/interlinear/:bookId/:chapter/:verse", async (request, reply) => {
    const chapter = positiveInteger(request.params.chapter);
    const verse = positiveInteger(request.params.verse);
    if (chapter === null || verse === null) {
      return reply.code(400).send({ error: "chapter and verse must be positive integers." });
    }
    const result = await database.query(
      `SELECT w.position, w.language, w.text, w.transliteration,
              w.parsing, w.parsing_full, w.gloss,
              COALESCE(array_agg(s.code ORDER BY s.code)
                FILTER (WHERE s.code IS NOT NULL), '{}') AS strongs
       FROM interlinear_word AS w
       LEFT JOIN interlinear_word_strong AS s
         USING (dataset_id, book_id, chapter, verse, position)
       WHERE w.dataset_id = 'bsb-interlinear'
         AND w.book_id = $1 AND w.chapter = $2 AND w.verse = $3
       GROUP BY w.dataset_id, w.book_id, w.chapter, w.verse, w.position,
                w.language, w.text, w.transliteration, w.parsing, w.parsing_full, w.gloss
       ORDER BY w.position`,
      [request.params.bookId.toUpperCase(), chapter, verse],
    );
    return { bookId: request.params.bookId.toUpperCase(), chapter, verse, words: result.rows };
  });

  app.get<{ Params: ChapterParams }>(
    "/api/v1/sermons/:bookId/:chapter",
    async (request, reply) => {
      const chapter = positiveInteger(request.params.chapter);
      if (chapter === null) return reply.code(400).send({ error: "chapter must be a positive integer." });
      const result = await database.query(
        `SELECT DISTINCT se.id, se.source_id, se.title, se.author,
                se.date_written, se.body, s.attribution
         FROM sermon AS se
         JOIN sermon_passage AS p ON p.sermon_id = se.id
         JOIN library_source AS s ON s.id = se.source_id
         WHERE p.book_id = $1 AND p.chapter = $2 AND ${SERVED_SOURCE_SCOPE}
         ORDER BY se.title, se.id`,
        [request.params.bookId.toUpperCase(), chapter],
      );
      return { bookId: request.params.bookId.toUpperCase(), chapter, sermons: result.rows };
    },
  );

  app.get<{ Querystring: SearchQuery }>("/api/v1/search", async (request, reply) => {
    const query = request.query.q?.trim();
    if (!query || query.length > 500) {
      return reply.code(400).send({ error: "q is required and must be at most 500 characters." });
    }
    const kinds = normalizeKinds(request.query.kind);
    if (kinds === null) return reply.code(400).send({ error: "kind contains an unsupported filter." });
    const limit = request.query.limit === undefined ? 20 : positiveInteger(request.query.limit);
    if (limit === null || limit > 100) return reply.code(400).send({ error: "limit must be between 1 and 100." });

    let after: PostgresSearchOptions["after"];
    let afterDocument: PostgresSearchOptions["afterDocument"];
    let afterStrong: PostgresSearchOptions["afterStrong"];
    if (request.query.after) {
      const parsed = parseCursor(request.query.after);
      if (!parsed) return reply.code(400).send({ error: "after is not a valid search cursor." });
      const passageIntent = parsePassageReference(query);
      const strongIntent = parseStrongNumber(query);
      if (passageIntent && parsed.type === "passage") {
        afterDocument = { kind: parsed.kind, documentId: parsed.documentId };
      } else if (strongIntent && parsed.type === "strong-number") {
        afterStrong = {
          bookId: parsed.bookId,
          chapter: parsed.chapter,
          verse: parsed.verse,
          position: parsed.position,
          datasetId: parsed.datasetId,
        };
      } else if (!passageIntent && !strongIntent && parsed.type === "lexical") {
        after = { score: parsed.score, documentId: parsed.documentId };
      } else {
        return reply.code(400).send({ error: "after cursor does not match the search query type." });
      }
    }
    const response = await searchPostgresQuery(database, query, {
      ...(kinds ? { kinds } : {}),
      ...(request.query.sourceId ? { sourceId: request.query.sourceId } : {}),
      limit: limit + 1,
      ...(after ? { after } : {}),
      ...(afterDocument ? { afterDocument } : {}),
      ...(afterStrong ? { afterStrong } : {}),
    });
    let next: string | null = null;
    const hasMore = response.results.length > limit;
    const pageResults = response.results.slice(0, limit);
    if (hasMore) {
      if (response.type === "lexical") {
        const last = response.results.slice(0, limit).at(-1);
        if (last) next = encodeCursor({ type: "lexical", score: last.score, documentId: last.documentId });
      } else if (response.type === "passage") {
        const last = response.results.slice(0, limit).at(-1);
        if (last) next = encodeCursor({ type: "passage", kind: last.kind, documentId: last.documentId });
      } else {
        const last = response.results.slice(0, limit).at(-1);
        if (last) {
          next = encodeCursor({
            type: "strong-number",
            bookId: last.bookId,
            chapter: last.chapter,
            verse: last.verse,
            position: last.position,
            datasetId: last.datasetId,
          });
        }
      }
    }
    return { ...response, results: pageResults, next, hasMore };
  });

  return app;
}

function positiveInteger(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function normalizeKinds(value: SearchQuery["kind"]): readonly SearchDocumentKind[] | undefined | null {
  if (value === undefined) return undefined;
  const values = Array.isArray(value) ? value : [value];
  if (values.some((kind) => !SEARCH_KINDS.has(kind))) return null;
  return values;
}

type ApiSearchCursor =
  | { readonly type: "lexical"; readonly score: number; readonly documentId: string }
  | { readonly type: "passage"; readonly kind: SearchDocumentKind; readonly documentId: string }
  | {
      readonly type: "strong-number";
      readonly bookId: string;
      readonly chapter: number;
      readonly verse: number;
      readonly position: number;
      readonly datasetId: string;
    };

function parseCursor(value: string): ApiSearchCursor | null {
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (decoded.type === "lexical" &&
      typeof decoded.score === "number" &&
      Number.isFinite(decoded.score) &&
      typeof decoded.documentId === "string" &&
      decoded.documentId.length > 0) {
      return {
        type: "lexical",
        score: decoded.score,
        documentId: decoded.documentId,
      };
    }
    if (
      decoded.type === "passage" &&
      typeof decoded.kind === "string" &&
      SEARCH_KINDS.has(decoded.kind) &&
      typeof decoded.documentId === "string" &&
      decoded.documentId.length > 0
    ) {
      return { type: "passage", kind: decoded.kind as SearchDocumentKind, documentId: decoded.documentId };
    }
    if (
      decoded.type === "strong-number" &&
      typeof decoded.bookId === "string" &&
      Number.isSafeInteger(decoded.chapter) &&
      Number.isSafeInteger(decoded.verse) &&
      Number.isSafeInteger(decoded.position) &&
      typeof decoded.datasetId === "string"
    ) {
      return {
        type: "strong-number",
        bookId: decoded.bookId,
        chapter: decoded.chapter as number,
        verse: decoded.verse as number,
        position: decoded.position as number,
        datasetId: decoded.datasetId,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function encodeCursor(cursor: ApiSearchCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

interface ReferenceCursor {
  readonly sourceVerse: number;
  readonly votes: number;
  readonly targetLabel: string;
  readonly sourceId: string;
  readonly id: string;
}

function parseReferenceCursor(value: string): ReferenceCursor | null {
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<ReferenceCursor>;
    return Number.isSafeInteger(decoded.sourceVerse) &&
      typeof decoded.votes === "number" &&
      Number.isFinite(decoded.votes) &&
      typeof decoded.targetLabel === "string" &&
      typeof decoded.sourceId === "string" &&
      typeof decoded.id === "string"
      ? decoded as ReferenceCursor
      : null;
  } catch {
    return null;
  }
}

/**
 * Inserts heading blocks before their verses. A translation that already has
 * its own headings is left untouched to avoid duplicates.
 */
function mergeSectionHeadings(
  payload: PassagePayload,
  headings: readonly { readonly verse: number; readonly title: string }[],
): PassagePayload {
  const blocks = payload.blocks;
  if (!blocks || blocks.length === 0 || headings.length === 0) return payload;
  if (blocks.some((block) => block.type === "heading")) return payload;

  const pending = [...headings].sort((left, right) => left.verse - right.verse);
  const merged: PassageBlock[] = [];
  for (const block of blocks) {
    if (block.type !== "paragraph") {
      merged.push(block);
      continue;
    }
    let verses: PassageVerse[] = [];
    const flush = () => {
      if (verses.length > 0) merged.push({ type: "paragraph", verses });
      verses = [];
    };
    for (const verse of block.verses ?? []) {
      while (pending.length > 0 && pending[0]!.verse <= verse.number) {
        flush();
        merged.push({ type: "heading", text: pending.shift()!.title });
      }
      verses.push(verse);
    }
    flush();
  }
  for (const heading of pending) merged.push({ type: "heading", text: heading.title });
  return { ...payload, blocks: merged };
}

function encodeReferenceCursor(row: {
  readonly source_verse: number;
  readonly votes: number;
  readonly target_label: string;
  readonly source_id: string;
  readonly id: string;
}): string {
  return Buffer.from(JSON.stringify({
    sourceVerse: row.source_verse,
    votes: row.votes,
    targetLabel: row.target_label,
    sourceId: row.source_id,
    id: row.id,
  })).toString("base64url");
}
