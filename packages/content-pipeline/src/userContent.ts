import { readdir } from "node:fs/promises";
import path from "node:path";
import { readJsonFile } from "./gzip.js";
import { importCommentaryArchive } from "./commentary.js";
import { importSermonArchive } from "./sermon.js";
import type { CommentarySource } from "./commentary.js";
import type { SermonArchive } from "./sermon.js";

export interface VerseMarkupRecord {
  readonly key: string;
  readonly translationId: string;
  readonly bookId: string;
  readonly chapter: number;
  readonly verse: number;
  readonly markup: Readonly<Record<string, string>>;
}

export interface VerseMarkupFile {
  readonly version: number;
  readonly entries: readonly VerseMarkupRecord[];
}

export interface UserContent {
  readonly markup: VerseMarkupFile;
  readonly commentaries: readonly CommentarySource[];
  readonly sermons: readonly SermonArchive[];
}

export async function importUserContent(root: string): Promise<UserContent> {
  const markup = await importVerseMarkup(path.join(root, "markup", "verse-markup.json.gz"));
  const commentaries = await importUserArchives(path.join(root, "commentaries"), "commentary");
  const sermons = await importUserArchives(path.join(root, "sermons"), "sermon");

  return { markup, commentaries, sermons };
}

export async function importVerseMarkup(filePath: string): Promise<VerseMarkupFile> {
  let raw: unknown;
  try {
    raw = readJsonFile(filePath);
  } catch {
    return { version: 1, entries: [] };
  }

  if (typeof raw !== "object" || raw === null) {
    throw new Error(`Invalid verse markup file: ${filePath}`);
  }
  const record = raw as { readonly version?: unknown; readonly verses?: unknown };
  if (record.version !== 1 || typeof record.verses !== "object" || record.verses === null) {
    throw new Error(`Invalid verse markup file: ${filePath}`);
  }

  const entries: VerseMarkupRecord[] = [];
  for (const [key, value] of Object.entries(record.verses)) {
    const parts = key.split("|");
    if (parts.length !== 4) continue;
    const [translationId, bookId, chapterText, verseText] = parts;
    if (translationId === undefined || bookId === undefined || chapterText === undefined || verseText === undefined) continue;
    const chapter = Number(chapterText);
    const verse = Number(verseText);
    if (!Number.isInteger(chapter) || !Number.isInteger(verse)) continue;
    if (typeof value !== "object" || value === null) continue;

    entries.push({
      key,
      translationId,
      bookId,
      chapter,
      verse,
      markup: value as Readonly<Record<string, string>>,
    });
  }

  return { version: 1, entries };
}

async function importUserArchives(directory: string, kind: "commentary" | "sermon"): Promise<any[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }

  const files = entries
    .filter((entry) => entry.isFile() && entry.name.startsWith("user-") && entry.name.endsWith(".json.gz"))
    .map((entry) => path.join(directory, entry.name))
    .sort();

  const imported: any[] = [];
  for (const filePath of files) {
    const sourceId = path.basename(filePath);
    if (kind === "commentary") {
      imported.push(importCommentaryArchive(filePath, sourceId));
    } else {
      imported.push(importSermonArchive(filePath, sourceId));
    }
  }
  return imported;
}
