import type { CommentaryEntry } from "../api.js";

export type CommentaryScope = "book" | "chapter" | "verse";

export const COMMENTARY_SCOPES: readonly { readonly id: CommentaryScope; readonly label: string }[] = [
  { id: "book", label: "Book" },
  { id: "chapter", label: "Chapter" },
  { id: "verse", label: "Verse" },
];

export function entryScope(entry: CommentaryEntry): CommentaryScope {
  if (entry.kind === "introduction") return "book";
  if (entry.verse === null && entry.verses.length === 0) return "chapter";
  return "verse";
}

export function entryMatchesScopes(
  entry: CommentaryEntry,
  scopes: readonly CommentaryScope[],
  selectedVerse: number | null,
): boolean {
  const scope = entryScope(entry);
  if (!scopes.includes(scope)) return false;
  if (scope !== "verse" || selectedVerse === null) return true;
  return entry.verse === selectedVerse || entry.verses.includes(selectedVerse);
}

export function entryLabel(entry: CommentaryEntry): string {
  if (entryScope(entry) === "book") return "Book comment";
  if (entryScope(entry) === "chapter") return "Chapter comment";
  if (entry.verses.length > 1) return `Verses ${entry.verses[0]}–${entry.verses[entry.verses.length - 1]}`;
  return entry.verse === null ? "Passage note" : `Verse ${entry.verse}`;
}

export function commentaryEmptyText(scopes: readonly CommentaryScope[], selectedVerse: number | null): string {
  if (scopes.length === 0) return "Choose Book, Chapter, or Verse comments to show.";
  if (selectedVerse !== null && scopes.length === 1 && scopes[0] === "verse") return "No verse comment is linked to this verse.";
  return "No commentary matches the selected comment types for this passage.";
}
