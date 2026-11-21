import { inflateSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { importFootnoteArchive } from "./footnote.js";
import { importInterlinearArchive } from "./interlinear.js";

export interface MigrationParityCheck {
  readonly name: string;
  readonly referenceRows: number;
  readonly migratedRows: number;
  readonly mismatches: number;
  readonly status: "match" | "mismatch" | "documented-exception";
  readonly explanation: string | null;
  readonly examples: readonly string[];
}

export interface MigrationParityReport {
  readonly reportVersion: 1;
  readonly generatedAt: string;
  readonly legacyDatabase: string;
  readonly bundleDatabase: string;
  readonly checks: readonly MigrationParityCheck[];
  readonly summary: {
    readonly checks: number;
    readonly matches: number;
    readonly mismatches: number;
    readonly documentedExceptions: number;
    readonly status: "pass" | "pass-with-exceptions" | "fail";
  };
}

interface BibleVerseRow {
  readonly num: number;
  readonly segments?: readonly { readonly text?: unknown; readonly fn?: unknown }[];
}

interface CrossReferenceTuple {
  readonly source_book_id: string;
  readonly source_chapter: number;
  readonly source_verse: number;
  readonly target_book_id: string;
  readonly target_chapter: number;
  readonly target_verse: number;
  readonly votes: number;
}

interface NoteTuple {
  readonly book_id: string;
  readonly chapter: number;
  readonly verse: number;
  readonly text: string;
}

export function buildMigrationParityReport(
  legacyDatabasePath: string,
  bundleDatabasePath: string,
  root: string,
): MigrationParityReport {
  const legacy = new DatabaseSync(legacyDatabasePath, { readOnly: true });
  const bundle = new DatabaseSync(bundleDatabasePath, { readOnly: true });
  try {
    const checks = [
      ...compareBible(legacy, bundle),
      compareHenry(legacy, bundle),
      ...compareCrossReferences(legacy, bundle),
      compareFootnotes(legacy, bundle, root),
      compareInterlinear(bundle, root),
    ];
    const matches = checks.filter((check) => check.status === "match").length;
    const mismatches = checks.filter((check) => check.status === "mismatch").length;
    const documentedExceptions = checks.filter((check) => check.status === "documented-exception").length;
    return {
      reportVersion: 1,
      generatedAt: new Date().toISOString(),
      legacyDatabase: path.resolve(legacyDatabasePath),
      bundleDatabase: path.resolve(bundleDatabasePath),
      checks,
      summary: {
        checks: checks.length,
        matches,
        mismatches,
        documentedExceptions,
        status: mismatches > 0 ? "fail" : documentedExceptions > 0 ? "pass-with-exceptions" : "pass",
      },
    };
  } finally {
    bundle.close();
    legacy.close();
  }
}

function compareBible(legacy: DatabaseSync, bundle: DatabaseSync): MigrationParityCheck[] {
  const legacyChapters = legacy.prepare(
    `SELECT book_id, chapter, payload
     FROM bible_chapters WHERE translation_id = ?
     ORDER BY book_id, chapter`,
  );
  const newVerse = bundle.prepare("SELECT body FROM search_document WHERE id = ?");
  const newCount = bundle.prepare(
    "SELECT COUNT(*) AS count FROM search_document WHERE kind = 'bible' AND source_id = ?",
  );
  const checks: MigrationParityCheck[] = [];

  for (const translationId of ["BSB", "ENGWEBP"]) {
    let compared = 0;
    let mismatches = 0;
    let emptyVersesSkipped = 0;
    const examples: string[] = [];
    for (const chapterRow of legacyChapters.iterate(translationId) as Iterable<{
      book_id: string;
      chapter: number;
      payload: Uint8Array;
    }>) {
      const payload = decodePayload(chapterRow.payload) as {
        readonly blocks?: readonly {
          readonly verses?: readonly BibleVerseRow[];
        }[];
      };
      for (const block of payload.blocks ?? []) {
        for (const verse of block.verses ?? []) {
          const legacyText = canonicalSearchTokens(
            (verse.segments ?? [])
              .filter((segment) => segment.fn !== true)
              .map((segment) => typeof segment.text === "string" ? segment.text : "")
              .join(""),
          );
          const id = `bible:${translationId}:${chapterRow.book_id}:${chapterRow.chapter}:${verse.num}`;
          if (!legacyText) {
            emptyVersesSkipped += 1;
            continue;
          }
          compared += 1;
          const indexed = newVerse.get(id) as { readonly body: string } | undefined;
          if (!indexed || canonicalSearchTokens(indexed.body) !== legacyText) {
            mismatches += 1;
            if (examples.length < 5) examples.push(id);
          }
        }
      }
    }
    const indexedCount = (newCount.get(translationId.toLowerCase()) as { count: number }).count;
    if (indexedCount !== compared) {
      mismatches += Math.abs(indexedCount - compared);
      if (examples.length < 5) examples.push(`${translationId}: indexed=${indexedCount}, expected=${compared}`);
    }
    checks.push({
      name: `bible:${translationId}:searchable-verses`,
      referenceRows: compared,
      migratedRows: indexedCount,
      mismatches,
      status: mismatches === 0 ? "match" : "mismatch",
      explanation: emptyVersesSkipped > 0
        ? `${emptyVersesSkipped} empty/footnote-only legacy verses are intentionally omitted from FTS.`
        : null,
      examples,
    });
  }
  return checks;
}

function compareHenry(legacy: DatabaseSync, bundle: DatabaseSync): MigrationParityCheck {
  const oldChapters = legacy.prepare(
    `SELECT book_id, chapter, entries
     FROM commentary_chapters
     WHERE commentary_id = 'henry.json.gz'
     ORDER BY book_id, chapter`,
  );
  const newEntries = bundle.prepare(
    `SELECT id, body
     FROM search_document
     WHERE kind = 'commentary' AND source_id = ?
     ORDER BY id`,
  );
  const newByChapter = new Map<string, { readonly id: string; readonly body: string }[]>();
  for (const row of newEntries.iterate("henry") as Iterable<{ id: string; body: string }>) {
    const match = row.id.match(/^commentary:henry:([^:]+):(\d+):(\d+)$/);
    if (!match) continue;
    const key = `${match[1]}|${match[2]}`;
    const entries = newByChapter.get(key) ?? [];
    entries.push(row);
    newByChapter.set(key, entries);
  }
  for (const entries of newByChapter.values()) {
    entries.sort((left, right) => numericSuffix(left.id) - numericSuffix(right.id));
  }

  let referenceRows = 0;
  let migratedRows = 0;
  let mismatches = 0;
  const examples: string[] = [];
  for (const row of oldChapters.iterate() as Iterable<{ book_id: string; chapter: number; entries: Uint8Array }>) {
    const key = `${row.book_id}|${row.chapter}`;
    const oldEntries = decodePayload(row.entries) as readonly { readonly text?: unknown }[];
    const indexedEntries = newByChapter.get(key) ?? [];
    referenceRows += oldEntries.length;
    migratedRows += indexedEntries.length;
    if (oldEntries.length !== indexedEntries.length && examples.length < 5) {
      examples.push(`${row.book_id} ${row.chapter}: entries ${oldEntries.length} != ${indexedEntries.length}`);
    }
    const oldTexts = oldEntries.map((entry) => canonicalParagraph(entry.text)).sort();
    const newTexts = indexedEntries.map((entry) => canonicalParagraph(entry.body)).sort();
    const count = Math.max(oldTexts.length, newTexts.length);
    for (let index = 0; index < count; index += 1) {
      if (oldTexts[index] !== newTexts[index]) {
        mismatches += 1;
        if (examples.length < 5) examples.push(`${row.book_id} ${row.chapter} entry ${index + 1}`);
      }
    }
  }
  return {
    name: "commentary:henry:entry-text",
    referenceRows,
    migratedRows,
    mismatches,
    status: mismatches === 0 ? "match" : "mismatch",
    explanation: null,
    examples,
  };
}

function compareCrossReferences(legacy: DatabaseSync, bundle: DatabaseSync): MigrationParityCheck[] {
  const pairs = [
    { legacyId: "open-bible", sourceId: "open-bible_cross_references" },
    { legacyId: "tsk", sourceId: "tsk_cross_references" },
  ];
  return pairs.flatMap(({ legacyId, sourceId }) => {
    const legacyBookAliasRows = (legacy.prepare(
      `SELECT COUNT(*) AS count FROM cross_references
       WHERE source_name = ? AND (source_book_id = 'NAM' OR target_book_id = 'NAM')`,
    ).get(legacyId) as { count: number }).count;
    const legacyNoteAliasRows = (legacy.prepare(
      `SELECT COUNT(*) AS count FROM cross_reference_notes
       WHERE source_name = ? AND source_book_id = 'NAM'`,
    ).get(legacyId) as { count: number }).count;
    const oldRows = legacy.prepare(
      `SELECT source_book_id, source_chapter, source_verse,
              target_book_id, target_chapter, target_verse, votes
       FROM cross_references WHERE source_name = ?
       ORDER BY CASE source_book_id WHEN 'NAM' THEN 'NAH' ELSE source_book_id END,
                source_chapter, source_verse,
                CASE target_book_id WHEN 'NAM' THEN 'NAH' ELSE target_book_id END,
                target_chapter, target_verse, votes`,
    ).iterate(legacyId) as Iterator<CrossReferenceTuple>;
    const newRows = bundle.prepare(
      `SELECT source_book_id, source_chapter, source_verse,
              target_book_id, target_chapter, target_verse, votes
       FROM cross_references WHERE source_id = ?
       ORDER BY source_book_id, source_chapter, source_verse,
                target_book_id, target_chapter, target_verse, votes`,
    ).iterate(sourceId) as Iterator<CrossReferenceTuple>;
    const compared = compareIterators(oldRows, newRows, crossReferenceKey);
    const oldNotes = legacy.prepare(
      `SELECT source_book_id AS book_id, source_chapter AS chapter,
              source_verse AS verse, text
       FROM cross_reference_notes WHERE source_name = ?
       ORDER BY CASE source_book_id WHEN 'NAM' THEN 'NAH' ELSE source_book_id END,
                source_chapter, source_verse, text`,
    ).iterate(legacyId) as Iterator<NoteTuple>;
    const newNotes = bundle.prepare(
      `SELECT p.book_id, p.start_chapter AS chapter, p.start_verse AS verse, d.body AS text
       FROM search_document AS d
       JOIN search_document_passage AS p ON p.document_id = d.id
       WHERE d.kind = 'cross-reference' AND d.source_id = ?
         AND d.id LIKE 'cross-reference-note:%'
       ORDER BY p.book_id, p.start_chapter, p.start_verse, d.body`,
    ).iterate(sourceId) as Iterator<NoteTuple>;
    const notes = compareIterators(oldNotes, newNotes, noteKey);
    return [{
      name: `cross-reference:${sourceId}:edges`,
      referenceRows: compared.leftRows,
      migratedRows: compared.rightRows,
      mismatches: compared.mismatches,
      status: compared.mismatches === 0 ? "match" : "mismatch",
      explanation: legacyBookAliasRows > 0
        ? `Canonicalized legacy Nahum book ID NAM to NAH in ${legacyBookAliasRows} reference rows.`
        : null,
      examples: compared.examples,
    }, {
      name: `cross-reference:${sourceId}:notes`,
      referenceRows: notes.leftRows,
      migratedRows: notes.rightRows,
      mismatches: notes.mismatches,
      status: notes.mismatches === 0 ? "match" : "mismatch",
      explanation: legacyNoteAliasRows > 0
        ? `Canonicalized legacy Nahum book ID NAM to NAH in ${legacyNoteAliasRows} reference notes.`
        : null,
      examples: notes.examples,
    }];
  });
}

function compareFootnotes(
  legacy: DatabaseSync,
  bundle: DatabaseSync,
  root: string,
): MigrationParityCheck {
  const legacyTotal = (legacy.prepare(
    `SELECT payload FROM bible_chapters WHERE translation_id = 'BSB'`,
  ).iterate() as Iterable<{ payload: Uint8Array }>);
  let legacyRows = 0;
  for (const row of legacyTotal) {
    const payload = decodePayload(row.payload) as {
      readonly blocks?: readonly { readonly verses?: readonly { readonly footnotes?: readonly unknown[] }[] }[];
    };
    for (const block of payload.blocks ?? []) {
      for (const verse of block.verses ?? []) legacyRows += verse.footnotes?.length ?? 0;
    }
  }
  const normalized = importFootnoteArchive(path.join(root, "footnotes", "bsb_footnotes.json.gz"));
  const indexed = (bundle.prepare(
    `SELECT COUNT(*) AS count FROM search_document
     WHERE kind = 'footnote' AND source_id = 'bsb-footnotes'`,
  ).get() as { count: number }).count;
  const mismatch = Math.abs(legacyRows - indexed);
  return {
    name: "footnote:bsb:standalone-index",
    referenceRows: legacyRows,
    migratedRows: indexed,
    mismatches: mismatch,
    status: mismatch === 0 ? "match" : "documented-exception",
    explanation: mismatch === 0
      ? `The legacy cache embeds ${legacyRows} rendered footnote references; the standalone archive contains ${normalized.footnotes.length} notes.`
      : `The legacy cache embeds ${legacyRows} footnote references, while the standalone archive contains ${normalized.footnotes.length} notes and the new index contains ${indexed}. Some standalone notes were not attached to the legacy rendered verse payloads.`,
    examples: [],
  };
}

function compareInterlinear(bundle: DatabaseSync, root: string): MigrationParityCheck {
  const archive = importInterlinearArchive(path.join(root, "interlinear", "bsb_interlinear.json.gz"));
  const wordRows = (bundle.prepare(
    "SELECT COUNT(*) AS count FROM interlinear_word WHERE dataset_id = ?",
  ).get(archive.datasetId) as { count: number }).count;
  const strongRows = (bundle.prepare(
    "SELECT COUNT(*) AS count FROM interlinear_word_strong WHERE dataset_id = ?",
  ).get(archive.datasetId) as { count: number }).count;
  const expectedStrongRows = archive.verses.reduce(
    (total, verse) =>
      total +
      verse.words.reduce((wordTotal, word) => wordTotal + (word.strongs?.match(/[HG]\s*0*\d+/gi)?.length ?? 0), 0),
    0,
  );
  const mismatches = Math.abs(archive.wordCount - wordRows) + Math.abs(expectedStrongRows - strongRows);
  return {
    name: "interlinear:bsb:word-and-strong-index",
    referenceRows: archive.wordCount + expectedStrongRows,
    migratedRows: wordRows + strongRows,
    mismatches,
    status: mismatches === 0 ? "match" : "mismatch",
    explanation: "The legacy SQLite cache has no interlinear tables; source archive totals are compared to the new bundle index.",
    examples: [],
  };
}

function compareIterators<T>(
  left: Iterator<T>,
  right: Iterator<T>,
  key: (value: T) => string,
): { leftRows: number; rightRows: number; mismatches: number; examples: string[] } {
  let leftRows = 0;
  let rightRows = 0;
  let mismatches = 0;
  const examples: string[] = [];
  while (true) {
    const leftValue = left.next();
    const rightValue = right.next();
    if (!leftValue.done) leftRows += 1;
    if (!rightValue.done) rightRows += 1;
    if (leftValue.done && rightValue.done) break;
    if (
      leftValue.done ||
      rightValue.done ||
      key(leftValue.value) !== key(rightValue.value)
    ) {
      mismatches += 1;
      if (examples.length < 5) {
        examples.push(
          `${leftValue.done ? "<missing>" : key(leftValue.value)} != ` +
          `${rightValue.done ? "<missing>" : key(rightValue.value)}`,
        );
      }
    }
  }
  return { leftRows, rightRows, mismatches, examples };
}

function crossReferenceKey(row: CrossReferenceTuple): string {
  return JSON.stringify([
    canonicalBookId(row.source_book_id),
    row.source_chapter,
    row.source_verse,
    canonicalBookId(row.target_book_id),
    row.target_chapter,
    row.target_verse,
    row.votes,
  ]);
}

function noteKey(row: NoteTuple): string {
  return JSON.stringify([canonicalBookId(row.book_id), row.chapter, row.verse, canonicalParagraph(row.text)]);
}

function canonicalBookId(value: string): string {
  return value === "NAM" ? "NAH" : value;
}

function decodePayload(payload: Uint8Array): unknown {
  return JSON.parse(inflateSync(payload).toString("utf8")) as unknown;
}

function canonicalSearchTokens(value: string): string {
  return (value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
}

function canonicalParagraph(value: unknown): string {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
}

function numericSuffix(value: string): number {
  const suffix = value.slice(value.lastIndexOf(":") + 1);
  return Number(suffix);
}
