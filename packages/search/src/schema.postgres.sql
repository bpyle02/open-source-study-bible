CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO schema_migrations (version, description)
VALUES (1, 'initial hosted public library and search schema')
ON CONFLICT (version) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES (2, 'allow explicitly imported local-only library sources')
ON CONFLICT (version) DO NOTHING;

INSERT INTO schema_migrations (version, description)
VALUES (3, 'track per-source content hashes for incremental imports')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS search_document (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  source_id TEXT,
  owner_id TEXT,
  title TEXT,
  body TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  content_hash TEXT NOT NULL,
  source_version TEXT NOT NULL,
  -- PostgreSQL rejects tsvectors above 1 MB. Very large commentary entries
  -- still keep their full body for reading and snippets, but only the first
  -- 50k characters are indexed for search.
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', left(body, 50000)), 'B')
  ) STORED
);

-- One-time upgrade for databases created before the indexed-text cap. The
-- guard makes this idempotent; dropping the generated column also drops its
-- GIN index, which the statements below recreate.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_attrdef AS definition
    JOIN pg_attribute AS attribute
      ON attribute.attrelid = definition.adrelid AND attribute.attnum = definition.adnum
    WHERE definition.adrelid = 'search_document'::regclass
      AND attribute.attname = 'search_vector'
      AND pg_get_expr(definition.adbin, definition.adrelid) LIKE '%left(%'
  ) THEN
    ALTER TABLE search_document DROP COLUMN IF EXISTS search_vector CASCADE;
    ALTER TABLE search_document ADD COLUMN search_vector TSVECTOR GENERATED ALWAYS AS (
      setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
      setweight(to_tsvector('simple', left(body, 50000)), 'B')
    ) STORED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS search_document_vector_idx
  ON search_document USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS search_document_owner_kind_idx
  ON search_document (owner_id, kind);
CREATE INDEX IF NOT EXISTS search_document_source_kind_idx
  ON search_document (source_id, kind);

CREATE TABLE IF NOT EXISTS search_document_passage (
  document_id TEXT NOT NULL REFERENCES search_document (id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  start_chapter INTEGER NOT NULL CHECK (start_chapter > 0),
  start_verse INTEGER NOT NULL CHECK (start_verse > 0),
  end_chapter INTEGER NOT NULL CHECK (end_chapter > 0),
  end_verse INTEGER NOT NULL CHECK (end_verse > 0),
  PRIMARY KEY (document_id, book_id, start_chapter, start_verse),
  CHECK (
    end_chapter > start_chapter OR
    (end_chapter = start_chapter AND end_verse >= start_verse)
  )
);

CREATE INDEX IF NOT EXISTS search_document_passage_lookup_idx
  ON search_document_passage (book_id, start_chapter, start_verse);

CREATE TABLE IF NOT EXISTS cross_references (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_book_id TEXT NOT NULL,
  source_chapter INTEGER NOT NULL CHECK (source_chapter > 0),
  source_verse INTEGER NOT NULL CHECK (source_verse > 0),
  target_book_id TEXT NOT NULL,
  target_chapter INTEGER NOT NULL CHECK (target_chapter > 0),
  target_verse INTEGER NOT NULL CHECK (target_verse > 0),
  target_end_book_id TEXT,
  target_end_chapter INTEGER,
  target_end_verse INTEGER,
  target_label TEXT NOT NULL,
  votes INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS cross_references_by_source_passage
  ON cross_references (source_book_id, source_chapter, source_verse, source_id)
  INCLUDE (target_label, target_book_id, target_chapter, target_verse, votes);
CREATE INDEX IF NOT EXISTS cross_references_by_target_passage
  ON cross_references (target_book_id, target_chapter, target_verse);

CREATE TABLE IF NOT EXISTS interlinear_word (
  dataset_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  verse INTEGER NOT NULL CHECK (verse > 0),
  position INTEGER NOT NULL CHECK (position > 0),
  language TEXT,
  text TEXT NOT NULL,
  transliteration TEXT,
  parsing TEXT,
  parsing_full TEXT,
  gloss TEXT,
  PRIMARY KEY (dataset_id, book_id, chapter, verse, position)
);

CREATE TABLE IF NOT EXISTS interlinear_word_strong (
  dataset_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chapter INTEGER NOT NULL,
  verse INTEGER NOT NULL,
  position INTEGER NOT NULL,
  code TEXT NOT NULL,
  PRIMARY KEY (dataset_id, book_id, chapter, verse, position, code),
  FOREIGN KEY (dataset_id, book_id, chapter, verse, position)
    REFERENCES interlinear_word (dataset_id, book_id, chapter, verse, position)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS interlinear_strong_lookup_idx
  ON interlinear_word_strong (code, book_id, chapter, verse);

CREATE TABLE IF NOT EXISTS active_library (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  bundle_id TEXT NOT NULL,
  bundle_schema_version INTEGER NOT NULL,
  activated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS library_source (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT,
  source_version TEXT NOT NULL,
  compressed_bytes BIGINT NOT NULL CHECK (compressed_bytes >= 0),
  expanded_bytes BIGINT NOT NULL CHECK (expanded_bytes >= 0),
  license_status TEXT NOT NULL,
  release_scope TEXT NOT NULL CHECK (release_scope IN ('public', 'local-only', 'unresolved')),
  provenance TEXT NOT NULL,
  license_url TEXT,
  attribution TEXT
);

-- Existing databases were created with a public-only release scope check.
ALTER TABLE library_source DROP CONSTRAINT IF EXISTS library_source_release_scope_check;
ALTER TABLE library_source
  ADD CONSTRAINT library_source_release_scope_check
  CHECK (release_scope IN ('public', 'local-only', 'unresolved'));

-- Hash of the normalized bundle content for this source. Incremental imports
-- compare it with the incoming manifest and only replace changed sources.
ALTER TABLE library_source ADD COLUMN IF NOT EXISTS content_sha256 TEXT;

CREATE TABLE IF NOT EXISTS bible_translation (
  translation_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES library_source (id)
);

CREATE TABLE IF NOT EXISTS bible_book (
  translation_id TEXT NOT NULL REFERENCES bible_translation (translation_id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  name TEXT NOT NULL,
  order_index INTEGER NOT NULL,
  PRIMARY KEY (translation_id, book_id),
  UNIQUE (translation_id, order_index)
);

CREATE TABLE IF NOT EXISTS bible_chapter (
  translation_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  title TEXT NOT NULL,
  payload JSONB NOT NULL,
  PRIMARY KEY (translation_id, book_id, chapter),
  FOREIGN KEY (translation_id, book_id)
    REFERENCES bible_book (translation_id, book_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS commentary_chapter (
  source_id TEXT NOT NULL REFERENCES library_source (id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  payload JSONB NOT NULL,
  PRIMARY KEY (source_id, book_id, chapter)
);

CREATE TABLE IF NOT EXISTS book_introduction (
  source_id TEXT NOT NULL REFERENCES library_source (id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (source_id, book_id)
);

CREATE TABLE IF NOT EXISTS lexicon_entry (
  source_id TEXT NOT NULL REFERENCES library_source (id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  definition TEXT NOT NULL,
  PRIMARY KEY (source_id, code)
);
CREATE INDEX IF NOT EXISTS lexicon_entry_code_idx ON lexicon_entry (code);

CREATE TABLE IF NOT EXISTS section_heading (
  source_id TEXT NOT NULL REFERENCES library_source (id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  verse INTEGER NOT NULL CHECK (verse >= 0),
  title TEXT NOT NULL,
  PRIMARY KEY (source_id, book_id, chapter, verse, title)
);
CREATE INDEX IF NOT EXISTS section_heading_lookup_idx
  ON section_heading (book_id, chapter, verse);

CREATE TABLE IF NOT EXISTS footnote (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES library_source (id) ON DELETE CASCADE,
  translation_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  note_id INTEGER,
  caller TEXT NOT NULL,
  body TEXT NOT NULL,
  reference_chapter INTEGER,
  reference_verse INTEGER
);
CREATE INDEX IF NOT EXISTS footnote_passage_lookup_idx
  ON footnote (translation_id, book_id, chapter, reference_verse);

CREATE TABLE IF NOT EXISTS sermon (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES library_source (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  date_written TEXT NOT NULL,
  body TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sermon_passage (
  sermon_id TEXT NOT NULL REFERENCES sermon (id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  chapter INTEGER NOT NULL CHECK (chapter > 0),
  verse INTEGER NOT NULL CHECK (verse > 0),
  PRIMARY KEY (sermon_id, book_id, chapter, verse)
);
CREATE INDEX IF NOT EXISTS sermon_passage_lookup_idx
  ON sermon_passage (book_id, chapter, verse);

CREATE TABLE IF NOT EXISTS library_release (
  bundle_id TEXT PRIMARY KEY,
  bundle_schema_version INTEGER NOT NULL,
  distribution TEXT NOT NULL DEFAULT 'public' CHECK (distribution IN ('public', 'local')),
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_count INTEGER NOT NULL CHECK (source_count >= 0)
);

-- Databases created before local-only imports lack the distribution column.
ALTER TABLE library_release ADD COLUMN IF NOT EXISTS distribution TEXT NOT NULL DEFAULT 'public';
