export type NoteScope = "book" | "chapter" | "verse";

export interface NoteRecord {
  readonly body: string;
  readonly updatedAt: string;
}

export type NoteMap = Readonly<Record<string, NoteRecord>>;

const STORAGE_KEY = "ossb-notes-v1";

export function noteKey(scope: NoteScope, bookId: string, chapter?: number, verse?: number): string {
  if (scope === "book") return `book:${bookId}`;
  if (scope === "chapter") return `chapter:${bookId}:${chapter}`;
  return `verse:${bookId}:${chapter}:${verse}`;
}

export function loadNotes(): NoteMap {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, NoteRecord] => {
          const value = entry[1] as Partial<NoteRecord> | null;
          return typeof value?.body === "string" && typeof value.updatedAt === "string";
        },
      ),
    );
  } catch {
    return {};
  }
}

export function saveNotes(notes: NoteMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // Storage can be full or disabled; the note stays in memory for this session.
  }
}

export function setNoteBody(notes: NoteMap, key: string, body: string): NoteMap {
  if (body.trim() === "") {
    const { [key]: _removed, ...rest } = notes;
    return rest;
  }
  return { ...notes, [key]: { body, updatedAt: new Date().toISOString() } };
}
