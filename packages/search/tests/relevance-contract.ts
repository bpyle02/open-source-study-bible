import assert from "node:assert/strict";
import type { SearchResult } from "../src/sqlite.js";

export const RELEVANCE_CASES: readonly {
  readonly query: string;
  readonly expectedIds: readonly string[];
}[] = [
  { query: '"in the beginning"', expectedIds: ["genesis-opening"] },
  { query: "shepherd", expectedIds: ["psalm-shepherd"] },
  { query: "grace mercy", expectedIds: ["grace-mercy"] },
];

export async function runSearchRelevanceContract(
  search: (query: string) => Promise<readonly Pick<SearchResult, "documentId">[]>,
): Promise<void> {
  for (const example of RELEVANCE_CASES) {
    const results = await search(example.query);
    assert.deepEqual(
      results.map((result) => result.documentId),
      example.expectedIds,
      `unexpected relevance result for query ${JSON.stringify(example.query)}`,
    );
  }
}
