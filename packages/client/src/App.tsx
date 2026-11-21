import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import {
  apiGet,
  searchUrl,
  type BibleBook,
  type BibleChapterResponse,
  type CommentaryResult,
  type CrossReferenceNote,
  type CrossReferenceResult,
  type FootnoteResult,
  type InterlinearWord,
  type LibrarySource,
  type SearchPage,
  type SearchResult,
  type SermonResult,
  type Translation,
} from "./api.js";

interface LibraryResponse {
  readonly bundle_id: string;
  readonly sources: readonly LibrarySource[];
  readonly translations: readonly Translation[];
}

interface BooksResponse {
  readonly books: readonly BibleBook[];
}

interface PassageStudies {
  readonly commentaries: readonly CommentaryResult[];
  readonly references: readonly CrossReferenceResult[];
  readonly referenceNotes: readonly CrossReferenceNote[];
  readonly footnotes: readonly FootnoteResult[];
  readonly sermons: readonly SermonResult[];
  readonly interlinear: readonly InterlinearWord[];
}

type StudyTab = "commentary" | "references" | "footnotes" | "interlinear" | "sermons";

const EMPTY_STUDIES: PassageStudies = {
  commentaries: [],
  references: [],
  referenceNotes: [],
  footnotes: [],
  sermons: [],
  interlinear: [],
};

const STUDY_TABS: readonly { readonly id: StudyTab; readonly label: string }[] = [
  { id: "commentary", label: "Commentary" },
  { id: "references", label: "References" },
  { id: "footnotes", label: "Footnotes" },
  { id: "interlinear", label: "Interlinear" },
  { id: "sermons", label: "Sermons" },
];

interface DeferredInstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ readonly outcome: "accepted" | "dismissed" }>;
}

export function App() {
  const [library, setLibrary] = useState<LibraryResponse | null>(null);
  const [translationId, setTranslationId] = useState("BSB");
  const [books, setBooks] = useState<readonly BibleBook[]>([]);
  const [bookId, setBookId] = useState("GEN");
  const [chapter, setChapter] = useState(1);
  const [selectedVerse, setSelectedVerse] = useState<number | null>(null);
  const [passage, setPassage] = useState<BibleChapterResponse | null>(null);
  const [passageError, setPassageError] = useState<string | null>(null);
  const [loadingPassage, setLoadingPassage] = useState(false);
  const [studies, setStudies] = useState<PassageStudies>(EMPTY_STUDIES);
  const [studyError, setStudyError] = useState<string | null>(null);
  const [loadingStudies, setLoadingStudies] = useState(false);
  const [activeTab, setActiveTab] = useState<StudyTab>("commentary");
  const [searchText, setSearchText] = useState("");
  const [searchPage, setSearchPage] = useState<SearchPage | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchingMore, setSearchingMore] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [installPrompt, setInstallPrompt] = useState<DeferredInstallPrompt | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeBook = useMemo(() => books.find((book) => book.id === bookId), [books, bookId]);
  const activeTranslation = useMemo(
    () => library?.translations.find((translation) => translation.id === translationId),
    [library, translationId],
  );
  const sourcesById = useMemo(
    () => new Map(library?.sources.map((source) => [source.id, source]) ?? []),
    [library],
  );

  useEffect(() => {
    const controller = new AbortController();
    apiGet<LibraryResponse>("/api/v1/library", controller.signal)
      .then((result) => setLibrary(result))
      .catch((error: unknown) => {
        if (!isAbort(error)) setNotice(messageOf(error));
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!library?.translations.length) return;
    if (!library.translations.some((translation) => translation.id === translationId)) {
      setTranslationId(library.translations.find((translation) => translation.id === "BSB")?.id
        ?? library.translations[0]!.id);
    }
  }, [library, translationId]);

  useEffect(() => {
    if (!translationId) return;
    const controller = new AbortController();
    setBooks([]);
    apiGet<BooksResponse>(`/api/v1/bibles/${encodeURIComponent(translationId)}/books`, controller.signal)
      .then((result) => setBooks(result.books))
      .catch((error: unknown) => {
        if (!isAbort(error)) setNotice(messageOf(error));
      });
    return () => controller.abort();
  }, [translationId]);

  useEffect(() => {
    if (!books.length || books.some((book) => book.id === bookId)) return;
    const preferred = books.find((book) => book.id === "GEN") ?? books[0]!;
    setBookId(preferred.id);
    setChapter(preferred.chapters[0] ?? 1);
  }, [books, bookId]);

  useEffect(() => {
    if (!activeBook || !activeBook.chapters.includes(chapter)) return;
    const controller = new AbortController();
    setLoadingPassage(true);
    setPassage(null);
    setPassageError(null);
    setSelectedVerse(null);
    apiGet<BibleChapterResponse>(
      `/api/v1/bibles/${encodeURIComponent(translationId)}/${encodeURIComponent(bookId)}/${chapter}`,
      controller.signal,
    )
      .then((result) => setPassage(result))
      .catch((error: unknown) => {
        if (!isAbort(error)) setPassageError(messageOf(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingPassage(false);
      });
    return () => controller.abort();
  }, [activeBook, bookId, chapter, translationId]);

  useEffect(() => {
    if (!activeBook) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const query = selectedVerse === null ? "" : `?verse=${selectedVerse}`;
    setLoadingStudies(true);
    setStudyError(null);

    const requests = [
      apiGet<{ commentaries: readonly CommentaryResult[] }>(
        `/api/v1/commentaries/${bookId}/${chapter}`,
        signal,
      ),
      apiGet<{ references: readonly CrossReferenceResult[] }>(
        `/api/v1/cross-references/${bookId}/${chapter}${query}`,
        signal,
      ),
      apiGet<{ notes: readonly CrossReferenceNote[] }>(
        `/api/v1/cross-reference-notes/${bookId}/${chapter}`,
        signal,
      ),
      apiGet<{ footnotes: readonly FootnoteResult[] }>(
        `/api/v1/footnotes/${translationId}/${bookId}/${chapter}`,
        signal,
      ),
      apiGet<{ sermons: readonly SermonResult[] }>(
        `/api/v1/sermons/${bookId}/${chapter}`,
        signal,
      ),
      selectedVerse === null
        ? Promise.resolve({ words: [] as readonly InterlinearWord[] })
        : apiGet<{ words: readonly InterlinearWord[] }>(
            `/api/v1/interlinear/${bookId}/${chapter}/${selectedVerse}`,
            signal,
          ),
    ] as const;

    Promise.allSettled(requests).then((results) => {
      if (signal.aborted) return;
      const [commentaries, references, notes, footnotes, sermons, interlinear] = results;
      setStudies({
        commentaries: fulfilled(commentaries)?.commentaries ?? [],
        references: fulfilled(references)?.references ?? [],
        referenceNotes: fulfilled(notes)?.notes ?? [],
        footnotes: fulfilled(footnotes)?.footnotes ?? [],
        sermons: fulfilled(sermons)?.sermons ?? [],
        interlinear: fulfilled(interlinear)?.words ?? [],
      });
      const failed = results.some((result) => result.status === "rejected");
      setStudyError(failed ? "Some study sources could not be loaded. Retry when you are online." : null);
      setLoadingStudies(false);
    });
    return () => controller.abort();
  }, [activeBook, bookId, chapter, selectedVerse, translationId]);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  useEffect(() => {
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => {
        setNotice("Offline reading could not be enabled on this browser.");
      });
    }
    const onInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as DeferredInstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", onInstall);
    return () => window.removeEventListener("beforeinstallprompt", onInstall);
  }, []);

  const navigateToPassage = useCallback((
    nextBookId: string,
    nextChapter: number,
    verse: number | null = null,
    preserveSearch = false,
  ) => {
    const normalized = nextBookId.toUpperCase();
    const nextBook = books.find((book) => book.id === normalized);
    if (!nextBook || !nextBook.chapters.includes(nextChapter)) return;
    setBookId(normalized);
    setChapter(nextChapter);
    setSelectedVerse(verse);
    if (!preserveSearch) setSearchPage(null);
  }, [books]);

  const search = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = searchText.trim();
    if (!query) return;
    setSearching(true);
    setSearchError(null);
    try {
      const page = await apiGet<SearchPage>(`/api/v1/search?${new URLSearchParams({ q: query, limit: "20" })}`);
      setSearchPage(page);
      if (page.type === "passage" && page.reference) {
        navigateToPassage(page.reference.book.id, page.reference.startChapter, page.reference.startVerse, true);
      }
    } catch (error) {
      setSearchError(messageOf(error));
      setSearchPage(null);
    } finally {
      setSearching(false);
    }
  };

  const loadMoreSearchResults = async () => {
    if (!searchPage?.next || !searchText.trim()) return;
    setSearchingMore(true);
    try {
      const page = await apiGet<SearchPage>(`/api/v1/search?${new URLSearchParams({
        q: searchText.trim(),
        limit: "20",
        after: searchPage.next,
      })}`);
      setSearchPage({ ...page, results: [...searchPage.results, ...page.results] });
    } catch (error) {
      setSearchError(messageOf(error));
    } finally {
      setSearchingMore(false);
    }
  };

  const selectSearchResult = (result: SearchResult) => {
    if (result.bookId && result.chapter) {
      navigateToPassage(result.bookId, result.chapter, result.verse ?? null);
      return;
    }
    const documentId = result.documentId ?? "";
    const bibleMatch = documentId.match(/^bible:[^:]+:([^:]+):(\d+):(\d+)$/);
    const sourceMatch = documentId.match(/^(?:commentary|footnote|cross-reference-note):[^:]+:([^:]+):(\d+):(\d+)/);
    const match = bibleMatch ?? sourceMatch;
    if (match) navigateToPassage(match[1]!, Number(match[2]), Number(match[3]));
    else setNotice(result.title ?? result.body?.slice(0, 160) ?? result.text?.slice(0, 160) ?? "Search result selected.");
  };

  const changeTranslation = (value: string) => {
    setTranslationId(value);
    setSelectedVerse(null);
  };

  const changeBook = (value: string) => {
    const next = books.find((book) => book.id === value);
    if (!next) return;
    setBookId(next.id);
    setChapter(next.chapters[0] ?? 1);
    setSelectedVerse(null);
  };

  const chapters = activeBook?.chapters ?? [];
  const chapterIndex = chapters.indexOf(chapter);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!activeBook || !chapters.length) return;
      if (event.key === "ArrowLeft" && chapterIndex > 0) {
        event.preventDefault();
        setChapter(chapters[chapterIndex - 1]!);
        setSelectedVerse(null);
      } else if (event.key === "ArrowRight" && chapterIndex >= 0 && chapterIndex < chapters.length - 1) {
        event.preventDefault();
        setChapter(chapters[chapterIndex + 1]!);
        setSelectedVerse(null);
      } else if (event.key === "Escape") {
        setSelectedVerse(null);
        setSearchPage(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeBook, chapters, chapterIndex]);
  const visibleFootnotes = selectedVerse === null
    ? studies.footnotes
    : studies.footnotes.filter((note) => note.reference_verse === null || note.reference_verse === selectedVerse);
  const visibleCommentaries = selectedVerse === null
    ? studies.commentaries
    : studies.commentaries.map((commentary) => ({
        ...commentary,
        payload: {
          entries: commentary.payload.entries.filter((entry) =>
            entry.kind === "introduction" ||
            entry.verse === selectedVerse ||
            entry.verses.includes(selectedVerse),
          ),
        },
      })).filter((commentary) => commentary.payload.entries.length > 0);

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  return (
    <div className="app-shell">
      <a className="skip-link" href="#reader">Skip to Bible passage</a>
      <header className="app-header">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">✝</div>
          <div>
            <p className="eyebrow">Open source · local first</p>
            <h1>Study Bible</h1>
          </div>
        </div>
        <div className="header-status">
          <span className={`connection-state ${online ? "is-online" : "is-offline"}`}>
            <span aria-hidden="true" />
            {online ? "Online" : "Offline"}
          </span>
          {installPrompt && <button className="quiet-button install-button" onClick={() => void installApp()}>Install app</button>}
        </div>
      </header>

      <main>
        {notice && (
          <div className="notice" role="status">
            <span>{notice}</span>
            <button className="icon-button" aria-label="Dismiss message" onClick={() => setNotice(null)}>×</button>
          </div>
        )}

        <section className="control-card" aria-label="Passage controls">
          <div className="control-heading">
            <div>
              <p className="eyebrow">Your reading place</p>
              <h2>Choose a passage</h2>
            </div>
            <span className="bundle-label" title={library?.bundle_id}>Library {library?.bundle_id.slice(0, 8) ?? "…"}</span>
          </div>
          <div className="passage-controls">
            <label>
              <span>Translation</span>
              <select
                aria-label="Translation"
                value={translationId}
                onChange={(event) => changeTranslation(event.target.value)}
                disabled={!library?.translations.length}
              >
                {(library?.translations ?? []).map((translation) => (
                  <option key={translation.id} value={translation.id}>{translation.title}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Book</span>
              <select aria-label="Book" value={bookId} onChange={(event) => changeBook(event.target.value)} disabled={!books.length}>
                {books.map((book) => <option key={book.id} value={book.id}>{book.name}</option>)}
              </select>
            </label>
            <label>
              <span>Chapter</span>
              <select
                aria-label="Chapter"
                value={chapter}
                onChange={(event) => {
                  setChapter(Number(event.target.value));
                  setSelectedVerse(null);
                }}
                disabled={!chapters.length}
              >
                {chapters.map((number) => <option key={number} value={number}>{number}</option>)}
              </select>
            </label>
            <div className="chapter-stepper" aria-label="Chapter navigation">
              <button
                className="icon-button"
                aria-label="Previous chapter"
                disabled={chapterIndex <= 0}
                onClick={() => setChapter(chapters[chapterIndex - 1]!)}
              >←</button>
              <button
                className="icon-button"
                aria-label="Next chapter"
                disabled={chapterIndex < 0 || chapterIndex >= chapters.length - 1}
                onClick={() => setChapter(chapters[chapterIndex + 1]!)}
              >→</button>
            </div>
          </div>
        </section>

        <section className="search-card" aria-label="Search the Bible library">
          <form onSubmit={(event) => void search(event)}>
            <label className="search-input-wrap">
              <span className="search-icon" aria-hidden="true">⌕</span>
              <span className="sr-only">Search passages, phrases, and Strong’s numbers</span>
              <input
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Search a passage, phrase, or Strong’s number…"
                autoComplete="off"
              />
            </label>
            <button className="primary-button" type="submit" disabled={searching || !searchText.trim()}>
              {searching ? "Searching…" : "Search"}
            </button>
          </form>
          {searchError && <p className="inline-error" role="alert">{searchError}</p>}
          {searchPage && (
            <section className="search-results" aria-label="Search results">
              <div className="search-results-heading">
                <h3>{searchPage.type === "strong-number" ? `Strong’s ${searchPage.code}` : "Search results"}</h3>
                <span>{searchPage.results.length}{searchPage.hasMore ? "+" : ""} results</span>
              </div>
              {searchPage.results.length === 0
                ? <p className="empty-state">No matching public results.</p>
                : searchPage.results.map((result) => (
                    <button
                      className="result-row"
                      key={result.documentId ?? `${result.code}:${result.bookId}:${result.chapter}:${result.verse}:${result.position}`}
                      onClick={() => selectSearchResult(result)}
                    >
                      <span className="result-kind">{formatKind(result.kind ?? (result.code ? "interlinear" : "result"))}</span>
                      <span className="result-copy">
                        <strong>{result.title ?? strongResultTitle(result)}</strong>
                        <span>{result.snippet ?? result.body ?? result.text ?? result.gloss ?? ""}</span>
                      </span>
                      <span className="result-arrow" aria-hidden="true">↗</span>
                    </button>
                  ))}
              {searchPage.next && (
                <button className="quiet-button load-more" onClick={() => void loadMoreSearchResults()} disabled={searchingMore}>
                  {searchingMore ? "Loading…" : "Load more results"}
                </button>
              )}
            </section>
          )}
        </section>

        <div className="reader-grid">
          <article className="reader-card" id="reader" aria-labelledby="passage-title">
            <div className="reader-topline">
              <span className="eyebrow">{activeTranslation?.title ?? translationId}</span>
              {selectedVerse !== null && (
                <button className="clear-selection" onClick={() => setSelectedVerse(null)}>
                  Clear verse selection
                </button>
              )}
            </div>
            {loadingPassage && <p className="loading-state" role="status">Opening your passage…</p>}
            {passageError && <p className="error-card" role="alert">{passageError}</p>}
            {!loadingPassage && !passageError && passage && (
              <>
                <header className="passage-title">
                  <p className="eyebrow">{passage.payload.bookName}</p>
                  <h2 id="passage-title">{passage.payload.bookName} <span>{passage.payload.chapter}</span></h2>
                  <p className="chapter-description">Select a verse to focus the study sources.</p>
                </header>
                <div className="bible-text">
                  {passage.payload.blocks.map((block, blockIndex) => block.type === "heading"
                    ? <h3 className="bible-heading" key={`heading-${blockIndex}`}>{block.text}</h3>
                    : (
                      <p className="verse-paragraph" key={`paragraph-${blockIndex}`}>
                        {(block.verses ?? []).map((verse) => (
                          <button
                            className={`verse-button ${selectedVerse === verse.number ? "is-selected" : ""}`}
                            key={verse.number}
                            aria-pressed={selectedVerse === verse.number}
                            aria-label={`Select verse ${verse.number}`}
                            onClick={() => setSelectedVerse((current) => current === verse.number ? null : verse.number)}
                          >
                            <span className="verse-number">{verse.number}</span>
                            <span className="verse-content">
                              {verse.segments.map((segment, segmentIndex) => (
                                <span
                                  className={`${segment.red ? "red-letter" : ""} ${segment.bold ? "bold-segment" : ""}`}
                                  key={`${verse.number}-${segmentIndex}`}
                                >{segment.text}</span>
                              ))}
                            </span>
                          </button>
                        ))}
                      </p>
                    ),
                  )}
                  {passage.attribution && <p className="attribution">{passage.attribution}</p>}
                </div>
              </>
            )}
            {!library && !notice && <p className="loading-state" role="status">Connecting to the public library…</p>}
          </article>

          <aside className="study-card" aria-label="Study sources">
            <div className="study-heading">
              <div>
                <p className="eyebrow">{selectedVerse ? `Verse ${selectedVerse}` : `${activeBook?.name ?? "Passage"} ${chapter}`}</p>
                <h2>Study sources</h2>
              </div>
              {loadingStudies && <span className="mini-loader" aria-label="Loading study sources" />}
            </div>
            <div className="study-tabs" role="tablist" aria-label="Study source categories">
              {STUDY_TABS.map((tab) => (
                <button
                  key={tab.id}
                  id={`tab-${tab.id}`}
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  aria-controls="study-panel"
                  onClick={() => setActiveTab(tab.id)}
                >{tab.label}</button>
              ))}
            </div>
            {studyError && <p className="inline-error" role="status">{studyError}</p>}
            <div id="study-panel" role="tabpanel" aria-labelledby={`tab-${activeTab}`} className="study-panel">
              {activeTab === "commentary" && (
                <CommentaryPanel
                  commentaries={visibleCommentaries}
                  sourcesById={sourcesById}
                  selectedVerse={selectedVerse}
                />
              )}
              {activeTab === "references" && (
                <ReferencesPanel references={studies.references} notes={studies.referenceNotes} sourcesById={sourcesById} />
              )}
              {activeTab === "footnotes" && <FootnotesPanel footnotes={visibleFootnotes} />}
              {activeTab === "interlinear" && (
                <InterlinearPanel words={studies.interlinear} selectedVerse={selectedVerse} />
              )}
              {activeTab === "sermons" && <SermonsPanel sermons={studies.sermons} />}
            </div>
          </aside>
        </div>
        <footer className="app-footer">
          <span>Public sources only · private notes stay on your device</span>
          <span>{online ? "Reading can continue with cached chapters when offline." : "Showing any passages cached on this device."}</span>
        </footer>
      </main>
    </div>
  );
}

function CommentaryPanel({
  commentaries,
  sourcesById,
  selectedVerse,
}: {
  readonly commentaries: readonly CommentaryResult[];
  readonly sourcesById: ReadonlyMap<string, LibrarySource>;
  readonly selectedVerse: number | null;
}) {
  if (commentaries.length === 0) return <EmptyState text={selectedVerse ? "No commentary is linked to this verse." : "No commentary is available for this chapter."} />;
  return (
    <div className="source-list">
      {commentaries.map((commentary) => {
        const source = sourcesById.get(commentary.source_id);
        return (
          <section className="source-card" key={commentary.source_id}>
            <header className="source-card-header">
              <div>
                <h3>{commentary.title}</h3>
                <p>{commentary.author}</p>
              </div>
              <span className="source-pill">{commentary.payload.entries.length} entries</span>
            </header>
            {commentary.payload.entries.map((entry, index) => (
              <div className="markdown-body commentary-entry" key={`${commentary.source_id}-${index}`}>
                <p className="entry-reference">{entry.kind === "introduction"
                  ? "Book introduction"
                  : entry.verse
                    ? `Verse ${entry.verse}`
                    : selectedVerse ? `Verse ${selectedVerse}` : "Passage note"}</p>
                <ReactMarkdown>{entry.text}</ReactMarkdown>
              </div>
            ))}
            {commentary.attribution && <p className="attribution">{commentary.attribution}</p>}
            {!commentary.attribution && source?.attribution && <p className="attribution">{source.attribution}</p>}
          </section>
        );
      })}
    </div>
  );
}

function ReferencesPanel({
  references,
  notes,
  sourcesById,
}: {
  readonly references: readonly CrossReferenceResult[];
  readonly notes: readonly CrossReferenceNote[];
  readonly sourcesById: ReadonlyMap<string, LibrarySource>;
}) {
  if (references.length === 0 && notes.length === 0) return <EmptyState text="No cross-references or notes for this selection." />;
  return (
    <div className="source-list">
      {references.length > 0 && (
        <section className="source-card">
          <h3>Related passages</h3>
          <ul className="reference-list">
            {references.map((reference) => (
              <li key={reference.id}>
                <span>{reference.target_label}</span>
                <span className="source-pill">{sourcesById.get(reference.source_id)?.title ?? reference.source_id}</span>
              </li>
            ))}
          </ul>
          <p className="attribution">Cross-reference data is provided by the sources listed above.</p>
        </section>
      )}
      {notes.map((note) => (
        <section className="source-card" key={note.id}>
          <p className="entry-reference">{note.title}</p>
          <div className="markdown-body"><ReactMarkdown>{note.body}</ReactMarkdown></div>
          {note.attribution && <p className="attribution">{note.attribution}</p>}
        </section>
      ))}
    </div>
  );
}

function FootnotesPanel({ footnotes }: { readonly footnotes: readonly FootnoteResult[] }) {
  if (footnotes.length === 0) return <EmptyState text="No footnotes for this selection." />;
  return (
    <div className="source-list">
      {footnotes.map((footnote) => (
        <section className="source-card footnote-card" key={footnote.id}>
          <span className="footnote-caller">{footnote.caller || "Note"}</span>
          <div className="markdown-body"><ReactMarkdown>{footnote.body}</ReactMarkdown></div>
          {footnote.attribution && <p className="attribution">{footnote.attribution}</p>}
        </section>
      ))}
    </div>
  );
}

function InterlinearPanel({
  words,
  selectedVerse,
}: {
  readonly words: readonly InterlinearWord[];
  readonly selectedVerse: number | null;
}) {
  if (selectedVerse === null) return <EmptyState text="Select a verse to explore its original-language words." />;
  if (words.length === 0) return <EmptyState text="No interlinear data is available for this verse." />;
  return (
    <div className="interlinear-list">
      {words.map((word) => (
        <article className="interlinear-word" key={word.position}>
          <span className="word-position">{word.position}</span>
          <div className="word-content">
            <strong lang={word.language === "Greek" ? "el" : word.language === "Hebrew" ? "he" : undefined}>
              {word.text}
            </strong>
            <span>{word.transliteration ?? "—"} · {word.gloss ?? "No gloss"}</span>
            {word.parsing_full && <small>{word.parsing_full}</small>}
            {word.strongs.length > 0 && <span className="strongs">{word.strongs.join(", ")}</span>}
          </div>
        </article>
      ))}
    </div>
  );
}

function SermonsPanel({ sermons }: { readonly sermons: readonly SermonResult[] }) {
  if (sermons.length === 0) return <EmptyState text="No public sermons are linked to this chapter." />;
  return (
    <div className="source-list">
      {sermons.map((sermon) => (
        <section className="source-card" key={sermon.id}>
          <h3>{sermon.title}</h3>
          <p className="entry-reference">{sermon.author} · {sermon.date_written}</p>
          <div className="markdown-body"><ReactMarkdown>{sermon.body}</ReactMarkdown></div>
          {sermon.attribution && <p className="attribution">{sermon.attribution}</p>}
        </section>
      ))}
    </div>
  );
}

function EmptyState({ text }: { readonly text: string }) {
  return <p className="empty-state">{text}</p>;
}

function fulfilled<T>(result: PromiseSettledResult<T>): T | null {
  return result.status === "fulfilled" ? result.value : null;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}

function formatKind(kind: string): string {
  return kind.replaceAll("-", " ");
}

function strongResultTitle(result: SearchResult): string {
  if (!result.bookId || !result.chapter || !result.verse) return result.documentId ?? "Search result";
  return `${result.code ?? "Strong’s number"} · ${result.bookId} ${result.chapter}:${result.verse}`;
}
