# Milestone 1 search and storage schema

This schema is a proposal for the rebuild. It separates immutable library
content, private user content, and derived search projections. It is designed
for PostgreSQL on the server and SQLite on installed clients.

## Design rules

1. Store searchable text in normalized rows, not compressed chapter BLOBs.
2. Keep raw source content for rendering and provenance.
3. Derive `search_document` rows from normalized content.
4. Update FTS projections in the same transaction as content changes.
5. Use stable IDs and content hashes for sync and bundle activation.
6. Keep private user documents in separate tables with owner scoping.

## Core lookup indexes

```sql
-- PostgreSQL
CREATE INDEX cross_references_by_source_passage
  ON cross_references (source_book_id, source_chapter, source_verse, source_id)
  INCLUDE (target_reference, target_book_id, target_chapter, target_verse, votes);

CREATE INDEX commentary_entries_by_passage
  ON commentary_entries (book_id, chapter, verse_start, verse_end);

CREATE INDEX sermon_passages_by_passage
  ON sermon_passages (book_id, chapter, verse);

CREATE INDEX footnotes_by_passage
  ON footnotes (translation_id, book_id, chapter, verse);

CREATE INDEX interlinear_verses_by_passage
  ON interlinear_verses (book_id, chapter, verse);
```

Equivalent SQLite indexes use the same leading columns. The current cache's
cross-reference primary key begins with `source_name`, which forces chapter
scans; the proposed index begins with the passage.

## PostgreSQL schema excerpt

```sql
CREATE TABLE search_document (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  source_id TEXT,
  owner_id TEXT,
  title TEXT,
  body TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  content_hash TEXT NOT NULL,
  source_version TEXT NOT NULL,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', body), 'B')
  ) STORED
);

CREATE INDEX search_document_vector_idx
  ON search_document USING GIN (search_vector);

CREATE INDEX search_document_owner_idx
  ON search_document (owner_id, kind);

CREATE TABLE search_document_passage (
  document_id TEXT NOT NULL REFERENCES search_document (id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  start_chapter INTEGER NOT NULL,
  start_verse INTEGER NOT NULL,
  end_chapter INTEGER NOT NULL,
  end_verse INTEGER NOT NULL,
  PRIMARY KEY (document_id, book_id, start_chapter, start_verse)
);

CREATE INDEX search_document_passage_lookup_idx
  ON search_document_passage (book_id, start_chapter, start_verse);
```

The `simple` text-search configuration preserves Unicode tokens. Accent-folded
and normalized forms can be stored in additional shadow columns when needed.

## SQLite FTS5 schema excerpt

The executable SQLite schema is maintained in
[`../../packages/search/src/schema.sqlite.sql`](../../packages/search/src/schema.sqlite.sql).
It uses the `id` column name in the external-content FTS table so FTS5 can read
the corresponding value from `search_document`. The PostgreSQL DDL is maintained
in [`../../packages/search/src/schema.postgres.sql`](../../packages/search/src/schema.postgres.sql).

```sql
CREATE VIRTUAL TABLE search_document_fts USING fts5(
  id UNINDEXED,
  kind UNINDEXED,
  title,
  body,
  content='search_document',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER search_document_ai AFTER INSERT ON search_document BEGIN
  INSERT INTO search_document_fts (rowid, id, kind, title, body)
  VALUES (new.rowid, new.id, new.kind, new.title, new.body);
END;

CREATE TRIGGER search_document_ad AFTER DELETE ON search_document BEGIN
  INSERT INTO search_document_fts (search_document_fts, rowid, id, kind, title, body)
  VALUES ('delete', old.rowid, old.id, old.kind, old.title, old.body);
END;

CREATE TRIGGER search_document_au AFTER UPDATE ON search_document BEGIN
  INSERT INTO search_document_fts (search_document_fts, rowid, id, kind, title, body)
  VALUES ('delete', old.rowid, old.id, old.kind, old.title, old.body);
  INSERT INTO search_document_fts (rowid, id, kind, title, body)
  VALUES (new.rowid, new.id, new.kind, new.title, new.body);
END;
```

The initial SQLite query and reference-intent implementation is in
[`../../packages/search/src/sqlite.ts`](../../packages/search/src/sqlite.ts) and
[`../../packages/search/src/references.ts`](../../packages/search/src/references.ts).
Private documents are excluded unless the query provides their matching owner
ID; public documents remain visible.

## Query strategy

1. Parse direct references before lexical search.
2. Parse exact Strong's numbers and route to interlinear results.
3. Run FTS with field weights: title/tags above headings/glosses above body.
4. Apply filters before pagination.
5. Use keyset pagination on `(score, document_id)`.
6. Return snippets as plain text with offsets, never raw HTML.
7. Merge private user documents only for the signed-in owner.

## Performance targets

- Passage lookup uses indexes beginning with book/chapter/verse.
- Search uses GIN/FTS indexes rather than scanning BLOBs.
- User edits update FTS projections in the same transaction.
- Bundle activation is atomic and versioned.
- Large archives are imported with streaming and chunked commits.
- Search results are paginated and virtualized in the UI.
