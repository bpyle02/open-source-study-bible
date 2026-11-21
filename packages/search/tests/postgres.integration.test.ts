import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  searchPostgresDocuments,
  searchPostgresQuery,
  searchPostgresStrongNumber,
  type PostgresQueryClient,
} from "../src/postgres.js";
import { runSearchRelevanceContract } from "./relevance-contract.js";

const connectionString = process.env.OSSB_TEST_POSTGRES_URL;
const schemaName = `ossb_relevance_${randomUUID().replaceAll("-", "")}`;
const schemaIdentifier = `"${schemaName}"`;

let client: Client | null = null;
let searchClient: PostgresQueryClient | null = null;

describe.skipIf(!connectionString)("PostgreSQL integration relevance contract", () => {
  beforeAll(async () => {
    client = new Client({ connectionString });
    await client.connect();
    await client.query(`CREATE SCHEMA ${schemaIdentifier}`);
    await client.query(`SET search_path TO ${schemaIdentifier}`);
    await client.query(readFileSync(new URL("../src/schema.postgres.sql", import.meta.url), "utf8"));

    searchClient = {
      async query<Row extends Record<string, unknown>>(sql: string, values: unknown[] = []) {
        const result = await client!.query(sql, values);
        return { rows: result.rows as readonly Row[] };
      },
    };

    await client.query(
      `INSERT INTO search_document
        (id, kind, source_id, owner_id, title, body, content_hash, source_version)
       VALUES
        ('genesis-opening', 'bible', 'bsb', NULL, 'Genesis 1:1', 'In the beginning God created the heavens and the earth.', 'h1', 'v1'),
        ('psalm-shepherd', 'bible', 'bsb', NULL, 'Psalm 23:1', 'The Lord is my shepherd; I shall not want.', 'h2', 'v1'),
        ('grace-mercy', 'commentary', 'henry', NULL, 'Grace and mercy', 'Grace is freely given; mercy meets us in need.', 'h3', 'v1'),
        ('false-positive', 'sermon', 'spurgeon', NULL, 'A different passage', 'Other words, unrelated to the search examples.', 'h4', 'v1'),
        ('private-note', 'user-content', NULL, 'owner-1', 'Private note', 'A secret phrase belongs to one owner.', 'h5', 'v1');
    `,
    );
  });

  afterAll(async () => {
    if (client) {
      try {
        await client.query("RESET search_path");
        await client.query(`DROP SCHEMA IF EXISTS ${schemaIdentifier} CASCADE`);
      } finally {
        await client.end();
        client = null;
        searchClient = null;
      }
    }
  });

  it("runs the shared search relevance cases against PostgreSQL", async () => {
    await runSearchRelevanceContract(async (query) => {
      const results = await searchPostgresDocuments(searchClient!, query);
      return results.map((result) => ({ documentId: result.documentId }));
    });
  });

  it("checks owner isolation, direct references, and Strong's lookup against PostgreSQL", async () => {
    await client!.query(
      `INSERT INTO search_document_passage
         (document_id, book_id, start_chapter, start_verse, end_chapter, end_verse)
       VALUES ('genesis-opening', 'GEN', 1, 1, 1, 1)`,
    );
    await client!.query(
      `INSERT INTO interlinear_word
        (dataset_id, book_id, chapter, verse, position, language, text, transliteration, gloss)
       VALUES ('bsb-interlinear', 'JHN', 1, 1, 1, 'Greek', 'λόγος', 'logos', 'word')`,
    );
    await client!.query(
      `INSERT INTO interlinear_word_strong
        (dataset_id, book_id, chapter, verse, position, code)
       VALUES ('bsb-interlinear', 'JHN', 1, 1, 1, 'G3056')`,
    );

    expect(await searchPostgresDocuments(searchClient!, "secret phrase")).toHaveLength(0);
    expect(await searchPostgresDocuments(searchClient!, "secret phrase", { ownerId: "owner-1" })).toMatchObject([
      { documentId: "private-note" },
    ]);

    const passage = await searchPostgresQuery(searchClient!, "Genesis 1:1");
    expect(passage.type).toBe("passage");
    if (passage.type === "passage") {
      expect(passage.results.map((result) => result.documentId)).toEqual(["genesis-opening"]);
    }

    expect(await searchPostgresStrongNumber(searchClient!, "g03056")).toMatchObject([
      { code: "G3056", bookId: "JHN", text: "λόγος", gloss: "word" },
    ]);
  });
});
