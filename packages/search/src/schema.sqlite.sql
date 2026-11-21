PRAGMA foreign_keys = ON;
PRAGMA user_version = 1;

CREATE TABLE IF NOT EXISTS search_document (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  source_id TEXT,
  owner_id TEXT,
  title TEXT,
  body TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  content_hash TEXT NOT NULL,
  source_version TEXT NOT NULL
);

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
  ON cross_references (source_book_id, source_chapter, source_verse, source_id);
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

CREATE VIRTUAL TABLE IF NOT EXISTS search_document_fts USING fts5(
  id UNINDEXED,
  kind UNINDEXED,
  title,
  body,
  content='search_document',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE IF NOT EXISTS search_document_vocab
  USING fts5vocab(search_document_fts, 'row');

CREATE TRIGGER IF NOT EXISTS search_document_ai
AFTER INSERT ON search_document BEGIN
  INSERT INTO search_document_fts (rowid, id, kind, title, body)
  VALUES (new.rowid, new.id, new.kind, new.title, new.body);
END;

CREATE TRIGGER IF NOT EXISTS search_document_ad
AFTER DELETE ON search_document BEGIN
  INSERT INTO search_document_fts (
    search_document_fts, rowid, id, kind, title, body
  )
  VALUES ('delete', old.rowid, old.id, old.kind, old.title, old.body);
END;

CREATE TRIGGER IF NOT EXISTS search_document_au
AFTER UPDATE ON search_document BEGIN
  INSERT INTO search_document_fts (
    search_document_fts, rowid, id, kind, title, body
  )
  VALUES ('delete', old.rowid, old.id, old.kind, old.title, old.body);
  INSERT INTO search_document_fts (rowid, id, kind, title, body)
  VALUES (new.rowid, new.id, new.kind, new.title, new.body);
END;
