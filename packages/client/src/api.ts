export interface LibrarySource {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly author: string | null;
  readonly license_status: string;
  readonly release_scope: "public" | "local-only" | "unresolved";
  readonly attribution: string | null;
}

export interface Translation {
  readonly id: string;
  readonly title: string;
}

export interface BibleBook {
  readonly id: string;
  readonly name: string;
  readonly order_index: number;
  readonly chapters: readonly number[];
}

export interface BibleWord {
  readonly text: string;
  readonly original: string | null;
  readonly transliteration: string | null;
  readonly strongs: readonly string[];
  readonly morphology: string | null;
}

export interface BibleSegment {
  readonly text: string;
  readonly red: boolean;
  readonly bold: boolean;
  readonly italic?: boolean;
  readonly marker?: "note" | "reference" | null;
  readonly word?: BibleWord | null;
}

export interface BibleVerse {
  readonly number: number;
  readonly segments: readonly BibleSegment[];
  readonly footnotes: readonly string[];
}

export interface BibleChapterBlock {
  readonly type: "heading" | "paragraph";
  readonly text?: string;
  readonly verses?: readonly BibleVerse[];
}

export interface BibleChapterPayload {
  readonly bookId: string;
  readonly bookName: string;
  readonly chapter: number;
  readonly heading: string;
  readonly blocks: readonly BibleChapterBlock[];
}

export interface BibleChapterResponse {
  readonly translation_id: string;
  readonly book_id: string;
  readonly chapter: number;
  readonly title: string;
  readonly payload: BibleChapterPayload;
  readonly attribution: string | null;
}

export interface CommentaryEntry {
  readonly verse: number | null;
  readonly verses: readonly number[];
  readonly text: string;
  readonly kind: "verse" | "chapter" | "introduction" | "passage" | "unknown";
}

export interface BookIntroductionResult {
  readonly source_id: string;
  readonly title: string;
  readonly author: string;
  readonly book_id: string;
  readonly body: string;
  readonly attribution: string | null;
}

export interface CommentaryResult {
  readonly source_id: string;
  readonly title: string;
  readonly author: string;
  readonly book_id: string;
  readonly chapter: number;
  readonly attribution: string | null;
  readonly payload: { readonly entries: readonly CommentaryEntry[] };
}

export interface FootnoteResult {
  readonly id: string;
  readonly note_id: number | null;
  readonly caller: string;
  readonly body: string;
  readonly reference_chapter: number | null;
  readonly reference_verse: number | null;
  readonly attribution: string | null;
}

export interface CrossReferenceResult {
  readonly id: string;
  readonly source_id: string;
  readonly source_verse: number;
  readonly target_label: string;
  readonly votes: number;
  readonly attribution: string | null;
}

export interface CrossReferenceNote {
  readonly id: string;
  readonly source_id: string;
  readonly title: string;
  readonly body: string;
  readonly verse: number;
  readonly attribution: string | null;
}

export interface InterlinearWord {
  readonly position: number;
  readonly language: string | null;
  readonly text: string;
  readonly transliteration: string | null;
  readonly parsing: string | null;
  readonly parsing_full: string | null;
  readonly gloss: string | null;
  readonly strongs: readonly string[];
}

export interface LexiconEntry {
  readonly source_id: string;
  readonly title: string;
  readonly code: string;
  readonly definition: string;
}

export interface LexiconResponse {
  readonly code: string;
  readonly entries: readonly LexiconEntry[];
}

export interface ActiveSourceSummary {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly author: string | null;
  readonly licenseStatus: string;
  readonly releaseScope: string;
  readonly provenance: string;
  readonly attribution: string | null;
}

export interface EswordModuleSummary {
  readonly fileName: string;
  readonly sourceId: string;
  readonly extension: string;
  readonly kind: string;
  readonly formatLabel: string;
  readonly sizeBytes: number;
  readonly title: string;
  readonly abbreviation: string | null;
  readonly sqliteAvailable: boolean;
  readonly encrypted: boolean;
  readonly supported: boolean;
  readonly status: "active" | "inactive";
  readonly inactiveCategory: string | null;
  readonly inactiveReason: string | null;
  readonly supersededBy: string | null;
  readonly activeSource: ActiveSourceSummary | null;
}

export interface EswordModuleListResponse {
  readonly directoryExists: boolean;
  readonly activeBundleId: string | null;
  readonly distribution: "public" | "local" | null;
  readonly modules: readonly EswordModuleSummary[];
}

export interface SqliteColumnSchema {
  readonly cid: number;
  readonly name: string;
  readonly declaredType: string;
  readonly storageKind: string | null;
  readonly notNull: boolean;
  readonly defaultValue: string | null;
  readonly primaryKey: boolean;
}

export interface SqliteIndexSchema {
  readonly name: string;
  readonly unique: boolean;
  readonly sql: string | null;
}

export interface SqliteTableSchema {
  readonly name: string;
  readonly rowCount: number;
  readonly sql: string | null;
  readonly columns: readonly SqliteColumnSchema[];
  readonly indexes: readonly SqliteIndexSchema[];
  readonly sampleRows: readonly Readonly<Record<string, string | number | null>>[];
}

export interface EswordModuleDetail extends EswordModuleSummary {
  readonly sqliteInfo: {
    readonly pageSize: number;
    readonly pageCount: number;
    readonly encoding: string;
    readonly userVersion: number;
    readonly applicationId: number;
  } | null;
  readonly details: Readonly<Record<string, string | number | null>>;
  readonly informationMarkdown: string | null;
  readonly importedCounts: Readonly<Record<string, number>> | null;
  readonly tables: readonly SqliteTableSchema[];
  readonly schemaSql: string | null;
}

export interface SermonResult {
  readonly id: string;
  readonly source_id: string;
  readonly title: string;
  readonly author: string;
  readonly date_written: string;
  readonly body: string;
  readonly attribution: string | null;
}

export interface SearchResult {
  readonly documentId?: string;
  readonly kind?: string;
  readonly sourceId?: string | null;
  readonly title?: string | null;
  readonly body?: string;
  readonly text?: string;
  readonly snippet?: string;
  readonly score?: number;
  readonly code?: string;
  readonly bookId?: string;
  readonly chapter?: number;
  readonly verse?: number;
  readonly position?: number;
  readonly datasetId?: string;
  readonly language?: string | null;
  readonly gloss?: string | null;
  readonly transliteration?: string | null;
  readonly parsing?: string | null;
  readonly parsingFull?: string | null;
}

export interface SearchPage {
  readonly type: "lexical" | "passage" | "strong-number";
  readonly results: readonly SearchResult[];
  readonly next: string | null;
  readonly hasMore: boolean;
  readonly code?: string;
  readonly reference?: {
    readonly book: { readonly id: string; readonly name: string };
    readonly startChapter: number;
    readonly startVerse: number | null;
    readonly endChapter: number;
    readonly endVerse: number | null;
  };
}

export interface SearchOptions {
  readonly query: string;
  readonly kinds?: readonly string[];
  readonly sourceId?: string;
  readonly limit?: number;
  readonly after?: string;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export async function apiGet<T>(route: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${route}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new Error("The study library could not be reached. Check your connection or try again.");
  }

  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const body = await response.json() as { error?: unknown; message?: unknown };
      if (typeof body.error === "string") message = body.error;
      else if (typeof body.message === "string") message = body.message;
    } catch {
      // The API response may have no JSON body.
    }
    throw new Error(message);
  }

  return response.json() as Promise<T>;
}

export function searchUrl(options: SearchOptions): string {
  const params = new URLSearchParams({ q: options.query, limit: String(options.limit ?? 20) });
  for (const kind of options.kinds ?? []) params.append("kind", kind);
  if (options.sourceId) params.set("sourceId", options.sourceId);
  if (options.after) params.set("after", options.after);
  return `/api/v1/search?${params.toString()}`;
}
