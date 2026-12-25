import { apiGet, type LexiconEntry, type LexiconResponse } from "../api.js";

const cache = new Map<string, readonly LexiconEntry[]>();
let sourcesKey = "";

/**
 * Called when the library's lexicon modules change. New or removed lexicons
 * invalidate cached definitions so they appear without clearing storage by
 * hand.
 */
export function setLexiconSources(sourceIds: readonly string[]): void {
  const next = [...sourceIds].sort().join(",");
  if (next === sourcesKey) return;
  sourcesKey = next;
  cache.clear();
}

/**
 * Looks up dictionary entries for a Strong's or morphology code. Results are
 * cached for the session because a reader revisits the same words constantly.
 */
export async function loadLexicon(code: string, signal?: AbortSignal): Promise<readonly LexiconEntry[]> {
  const normalized = code.trim().toUpperCase();
  if (!/^[HG]\d+$/.test(normalized)) return [];
  const cached = cache.get(normalized);
  if (cached) return cached;
  const response = await apiGet<LexiconResponse>(
    `/api/v1/lexicon/${encodeURIComponent(normalized)}`,
    signal,
  );
  // Empty results are not cached: a lexicon added later must be picked up on
  // the next lookup instead of staying "no definition" for the session.
  if (response.entries.length > 0) cache.set(normalized, response.entries);
  return response.entries;
}
