import { describe, expect, it } from "vitest";
import {
  searchPostgresByPassage,
  searchPostgresDocuments,
  searchPostgresQuery,
  searchPostgresStrongNumber,
  type PostgresQueryClient,
} from "../src/postgres.js";

interface CapturedQuery {
  readonly sql: string;
  readonly values: unknown[];
}

function fakeClient(rows: readonly Record<string, unknown>[] = []): {
  readonly client: PostgresQueryClient;
  readonly queries: CapturedQuery[];
} {
  const queries: CapturedQuery[] = [];
  const client: PostgresQueryClient = {
    async query<Row extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
      queries.push({ sql, values });
      return { rows: rows as readonly Row[] };
    },
  };
  return { client, queries };
}

describe("PostgreSQL search adapter", () => {
  it("uses bound values, owner scope, filters, and descending-rank cursor pagination", async () => {
    const { client, queries } = fakeClient([{
      document_id: "doc-1",
      kind: "bible",
      source_id: "bsb",
      title: "Genesis 1:1",
      body: "In the beginning",
      snippet: "In the beginning",
      score: "0.42",
    }]);

    const results = await searchPostgresDocuments(client, '"in the beginning"', {
      ownerId: "owner",
      kinds: ["bible"],
      sourceId: "bsb",
      after: { score: 0.5, documentId: "doc-0" },
      limit: 10,
    });
    expect(results).toMatchObject([{ documentId: "doc-1", score: 0.42 }]);
    expect(queries[0]?.sql).toContain("websearch_to_tsquery");
    expect(queries[0]?.sql).toContain("d.owner_id IS NULL OR d.owner_id = $2");
    expect(queries[0]?.sql).toContain("pg_column_size(d.search_vector)");
    expect(queries[0]?.sql).toContain("d.id > $6");
    // Snippets only: search must never transfer whole commentary bodies.
    expect(queries[0]?.sql).toContain("left(d.body, 320) AS snippet");
    expect(queries[0]?.sql).not.toMatch(/^\s*d\.body,\s*$/m);
    expect(queries[0]?.values).toEqual([
      '"in the beginning"',
      "owner",
      ["bible"],
      "bsb",
      0.5,
      "doc-0",
      10,
    ]);
  });

  it("routes Bible references and Strong's IDs to structured tables", async () => {
    const { client, queries } = fakeClient();
    const passage = await searchPostgresByPassage(client, {
      book: { id: "JHN", name: "John", order: 43, testament: "new" },
      startChapter: 3,
      startVerse: 16,
      endChapter: 3,
      endVerse: 18,
    });
    expect(passage).toEqual([]);
    expect(queries[0]?.sql).toContain("search_document_passage");

    await searchPostgresStrongNumber(client, "g03056", { datasetId: "bsb-interlinear" });
    expect(queries[1]?.sql).toContain("interlinear_word_strong");
    expect(queries[1]?.values).toEqual(["G3056", "bsb-interlinear", 20]);

    const routed = await searchPostgresQuery(client, "John 3:16");
    expect(routed.type).toBe("passage");
  });
});
