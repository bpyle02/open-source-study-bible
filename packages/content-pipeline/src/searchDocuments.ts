import { createHash } from "node:crypto";
import type { BibleTranslation } from "./bible.js";
import type { CommentarySource } from "./commentary.js";
import type { CrossReferenceSource } from "./crossReference.js";
import type { FootnoteArchive } from "./footnote.js";
import type { InterlinearArchive } from "./interlinear.js";
import type { SermonArchive } from "./sermon.js";
import type { SourceRecord } from "./sources.js";
import type { SearchDocumentInput } from "@ossb/search";
import { indexCrossReferences, indexInterlinearVerses, indexSearchDocuments } from "@ossb/search";

export function indexNormalizedSource(
  source: SourceRecord,
  normalized: unknown,
  database: import("node:sqlite").DatabaseSync,
  options: { allowLocalSources?: boolean } = {},
): number {
  if (source.private || source.releaseScope === "private") {
    throw new Error(`Private source data may not enter a bundle index: ${source.path}`);
  }
  if (source.releaseScope !== "public" && options.allowLocalSources !== true) {
    throw new Error(`Only allowlisted public source data may enter a public bundle index: ${source.path}`);
  }

  const documents = documentsForSource(source, normalized);
  indexSearchDocuments(database, documents);
  if (source.kind === "interlinear") {
    const archive = normalized as InterlinearArchive;
    indexInterlinearVerses(database, archive.datasetId, archive.verses);
  }
  if (source.kind === "cross-reference") {
    const archive = normalized as CrossReferenceSource;
    indexCrossReferences(database, source.id, archive.references);
  }
  return documents.length;
}

export function documentsForSource(source: SourceRecord, normalized: unknown): readonly SearchDocumentInput[] {
  switch (source.kind) {
    case "bible":
      return bibleDocuments(source, normalized as BibleTranslation);
    case "commentary":
      return commentaryDocuments(source, normalized as CommentarySource);
    case "sermon":
      return sermonDocuments(source, normalized as SermonArchive);
    case "cross-reference":
      return crossReferenceDocuments(source, normalized as CrossReferenceSource);
    case "footnote":
      return footnoteDocuments(source, normalized as FootnoteArchive);
    case "interlinear":
      // Strong-number lookups use the normalized indexed word relation rather
      // than creating hundreds of thousands of duplicate FTS documents.
      return [];
    default:
      return [];
  }
}

function bibleDocuments(source: SourceRecord, bible: BibleTranslation): SearchDocumentInput[] {
  const documents: SearchDocumentInput[] = [];
  for (const chapter of bible.chapters) {
    for (const block of chapter.blocks) {
      for (const verse of block.verses ?? []) {
        // Markers are visual note callers, not part of the searchable text.
        const body = verse.segments.filter((segment) => !segment.marker).map((segment) => segment.text).join("").trim();
        if (!body) continue;
        documents.push(makeDocument({
          id: `bible:${bible.translationId}:${chapter.bookId}:${chapter.chapter}:${verse.number}`,
          kind: "bible",
          source,
          title: `${chapter.bookName} ${chapter.chapter}:${verse.number}`,
          body,
          passages: [{
            bookId: chapter.bookId,
            startChapter: chapter.chapter,
            startVerse: verse.number,
            endChapter: chapter.chapter,
            endVerse: verse.number,
          }],
        }));
      }
    }
  }
  return documents;
}

function commentaryDocuments(source: SourceRecord, commentary: CommentarySource): SearchDocumentInput[] {
  const documents: SearchDocumentInput[] = [];
  for (const chapter of commentary.chapters) {
    chapter.entries.forEach((entry, index) => {
      if (!entry.text.trim()) return;
      const verses = entry.verses;
      const startVerse = verses.length > 0 ? Math.min(...verses) : null;
      const endVerse = verses.length > 0 ? Math.max(...verses) : null;
      const reference = startVerse === null ? "" : `:${startVerse}${endVerse !== startVerse ? `-${endVerse}` : ""}`;
      documents.push(makeDocument({
        id: `commentary:${source.id}:${chapter.bookId}:${chapter.chapter}:${index + 1}`,
        kind: "commentary",
        source,
        title: `${commentary.title} — ${chapter.bookId} ${chapter.chapter}${reference}`,
        body: entry.text,
        passages: startVerse === null || endVerse === null
          ? []
          : [{
              bookId: chapter.bookId,
              startChapter: chapter.chapter,
              startVerse,
              endChapter: chapter.chapter,
              endVerse,
            }],
      }));
    });
  }
  for (const introduction of commentary.bookIntroductions) {
    if (!introduction.text.trim()) continue;
    documents.push(makeDocument({
      id: `book-introduction:${source.id}:${introduction.bookId}`,
      kind: "book-introduction",
      source,
      title: `${commentary.title} — ${introduction.bookId} introduction`,
      body: introduction.text,
    }));
  }
  // Cross-reference-style commentary (TSKe) is served by the References tab,
  // which reads `cross-reference-note:*` documents.
  for (const [index, note] of (commentary.referenceNotes ?? []).entries()) {
    if (!note.text.trim()) continue;
    documents.push(makeDocument({
      id: `cross-reference-note:${source.id}:${note.bookId}:${note.chapter}:${note.verse}:${index}`,
      kind: "cross-reference",
      source,
      title: note.title,
      body: note.text,
      passages: [{
        bookId: note.bookId,
        startChapter: note.chapter,
        startVerse: note.verse,
        endChapter: note.chapter,
        endVerse: note.endVerse ?? note.verse,
      }],
    }));
  }
  return documents;
}

function sermonDocuments(source: SourceRecord, archive: SermonArchive): SearchDocumentInput[] {
  return archive.sermons.map((sermon) => makeDocument({
    id: `sermon:${source.id}:${sermon.id}`,
    kind: "sermon",
    source,
    title: sermon.title,
    body: sermon.text,
    passages: sermon.references
      .filter((reference) => reference.bookId !== null)
      .map((reference) => ({
        bookId: reference.bookId!,
        startChapter: reference.chapter,
        startVerse: reference.verse,
        endChapter: reference.chapter,
        endVerse: reference.verse,
      })),
  }));
}

function crossReferenceDocuments(source: SourceRecord, archive: CrossReferenceSource): SearchDocumentInput[] {
  const documents: SearchDocumentInput[] = [];
  for (const [index, note] of archive.notes.entries()) {
    documents.push(makeDocument({
      id: `cross-reference-note:${source.id}:${note.source.bookId}:${note.source.chapter}:${note.source.verse}:${index}`,
      kind: "cross-reference",
      source,
      title: `${note.source.bookId} ${note.source.chapter}:${note.source.verse} reference note`,
      body: note.text,
      passages: [{
        bookId: note.source.bookId,
        startChapter: note.source.chapter,
        startVerse: note.source.verse,
        endChapter: note.source.chapter,
        endVerse: note.source.verse,
      }],
    }));
  }
  return documents;
}

function footnoteDocuments(source: SourceRecord, archive: FootnoteArchive): SearchDocumentInput[] {
  return archive.footnotes
    .filter((footnote) => footnote.text.trim() !== "")
    .map((footnote) => makeDocument({
      id: `footnote:${source.id}:${footnote.id}`,
      kind: "footnote",
      source,
      title: `${footnote.bookId} ${footnote.chapter}${footnote.reference ? `:${footnote.reference.verse}` : ""} footnote`,
      body: footnote.text,
      passages: [{
        bookId: footnote.bookId,
        startChapter: footnote.reference?.chapter ?? footnote.chapter,
        startVerse: footnote.reference?.verse ?? 1,
        endChapter: footnote.reference?.chapter ?? footnote.chapter,
        endVerse: footnote.reference?.verse ?? 2_147_483_647,
      }],
    }));
}

function makeDocument(input: {
  readonly id: string;
  readonly kind: SearchDocumentInput["kind"];
  readonly source: SourceRecord;
  readonly title: string;
  readonly body: string;
  readonly passages?: SearchDocumentInput["passages"];
}): SearchDocumentInput {
  const contentHash = createHash("sha256").update(`${input.title}\u0000${input.body}`).digest("hex");
  return {
    id: input.id,
    kind: input.kind,
    sourceId: input.source.id,
    ownerId: null,
    title: input.title,
    body: input.body,
    contentHash,
    sourceVersion: input.source.sha256 ?? "unhashed",
    ...(input.passages === undefined ? {} : { passages: input.passages }),
  };
}
