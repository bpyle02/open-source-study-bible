import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { BookOpen, ChevronLeft, ChevronRight, Download, NotebookPen, PanelRight, Search, Settings, Wifi, WifiOff, X } from "lucide-react";
import {
  apiGet,
  type BibleBook,
  type BibleChapterResponse,
  type BibleSegment,
  type BibleWord,
  type BookIntroductionResult,
  type CommentaryResult,
  type CrossReferenceNote,
  type CrossReferenceResult,
  type FootnoteResult,
  type LibrarySource,
  type SearchPage,
  type SearchResult,
  type Translation,
} from "./api.js";
import { CommentaryPanel, searchResultTitle } from "./components/study-panels.js";
import { PassageReader, type BibleLayout, type InterlinearMode, type VerseMarkers } from "./components/passage-reader.js";
import { SettingsDialog } from "./components/settings-dialog.js";
import { ModuleManager } from "./components/module-manager.js";
import { VersePopup } from "./components/verse-popup.js";
import { NotesPanel, type NotesMode } from "./components/notes-panel.js";
import { loadNotes, noteKey, saveNotes, setNoteBody, type NoteMap, type NoteScope } from "./lib/notes.js";
import { setLexiconSources } from "./lib/lexicon.js";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { entryMatchesScopes, type CommentaryScope } from "./lib/commentary.js";
import { cn } from "@/lib/utils";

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
  readonly introductions: readonly BookIntroductionResult[];
  readonly references: readonly CrossReferenceResult[];
  readonly referenceNotes: readonly CrossReferenceNote[];
  readonly footnotes: readonly FootnoteResult[];
}

const EMPTY_STUDIES: PassageStudies = {
  commentaries: [],
  introductions: [],
  references: [],
  referenceNotes: [],
  footnotes: [],
};

const SETTINGS_KEY = "ossb-settings-v1";

function loadInterlinearMode(): InterlinearMode {
  try {
    const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as { interlinearMode?: unknown };
    return settings.interlinearMode === "inline" ? "inline" : "tap";
  } catch {
    return "tap";
  }
}

function loadBibleLayout(): BibleLayout {
  try {
    const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as { bibleLayout?: unknown };
    return settings.bibleLayout === "verse" ? "verse" : "paragraph";
  } catch {
    return "paragraph";
  }
}

function segmentsForVerse(passage: BibleChapterResponse | null, verse: number): readonly BibleSegment[] {
  for (const block of passage?.payload.blocks ?? []) {
    for (const candidate of block.verses ?? []) {
      if (candidate.number === verse) return candidate.segments;
    }
  }
  return [];
}

// Desktop split view starts at 900px; below that each section fills the screen.
const SECTION_FULL_SCREEN = "max-[899px]:-mx-3 max-[899px]:min-h-dvh max-[899px]:rounded-none max-[899px]:border-0 max-[899px]:shadow-none sm:max-[899px]:-mx-4";
const READER_SHARE_DEFAULT = 62;
const BOTH_PANES_MAX_SHARE = 50;
const READER_SHARE_RANGE = { min: 30, max: 75 } as const;
const PANEL_CARD = "flex min-h-0 min-w-0 flex-col rounded-2xl border border-border/80 bg-card p-5 shadow-sm sm:p-7 min-[900px]:overflow-hidden";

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
  const [commentaryScope, setCommentaryScope] = useState<CommentaryScope>("chapter");
  const [interlinearMode, setInterlinearMode] = useState<InterlinearMode>(loadInterlinearMode);
  const [bibleLayout, setBibleLayout] = useState<BibleLayout>(loadBibleLayout);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modulesOpen, setModulesOpen] = useState(false);
  const [versePopup, setVersePopup] = useState<number | null>(null);
  const [focusedWord, setFocusedWord] = useState<BibleWord | null>(null);
  const [studyOpen, setStudyOpen] = useState(true);
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesScope, setNotesScope] = useState<NoteScope>("chapter");
  const [notesMode, setNotesMode] = useState<NotesMode>("edit");
  const [notes, setNotes] = useState<NoteMap>(loadNotes);

  useEffect(() => {
    saveNotes(notes);
  }, [notes]);

  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ interlinearMode, bibleLayout }));
  }, [interlinearMode, bibleLayout]);

  useEffect(() => {
    if (selectedVerse !== null) setNotesScope("verse");
  }, [selectedVerse]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [readerShare, setReaderShare] = useState(READER_SHARE_DEFAULT);
  const splitRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const [searchText, setSearchText] = useState("");
  const searchControllerRef = useRef<AbortController | null>(null);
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

  // A newly imported lexicon module must appear in existing Bibles, so the
  // lookup cache is keyed by the current set of lexicon sources.
  useEffect(() => {
    setLexiconSources(
      (library?.sources ?? []).filter((source) => source.kind === "lexicon").map((source) => source.id),
    );
  }, [library]);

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
    setVersePopup(null);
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

  // Chapter-level studies are large (the commentary can be ~1 MB). They only
  // depend on the passage, so selecting a verse must not fetch them again.
  useEffect(() => {
    if (!activeBook) return;
    const controller = new AbortController();
    const signal = controller.signal;
    setLoadingStudies(true);
    setStudyError(null);
    setStudies((current) => ({
      ...current,
      commentaries: [],
      introductions: [],
      referenceNotes: [],
      footnotes: [],
      references: [],
    }));

    // References are loaded for the whole chapter so every verse can show its
    // reference marker; the verse popup filters them by verse.
    const requests = [
      apiGet<{ commentaries: readonly CommentaryResult[] }>(
        `/api/v1/commentaries/${bookId}/${chapter}`,
        signal,
      ),
      apiGet<{ introductions: readonly BookIntroductionResult[] }>(
        `/api/v1/introductions/${bookId}`,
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
      apiGet<{ references: readonly CrossReferenceResult[] }>(
        `/api/v1/cross-references/${bookId}/${chapter}?limit=1000`,
        signal,
      ),
    ] as const;

    Promise.allSettled(requests).then((results) => {
      if (signal.aborted) return;
      const [commentaries, introductions, notes, footnotes, references] = results;
      setStudies((current) => ({
        ...current,
        commentaries: fulfilled(commentaries)?.commentaries ?? [],
        introductions: fulfilled(introductions)?.introductions ?? [],
        referenceNotes: fulfilled(notes)?.notes ?? [],
        footnotes: fulfilled(footnotes)?.footnotes ?? [],
        references: fulfilled(references)?.references ?? [],
      }));
      const failed = results.some((result) => result.status === "rejected");
      if (failed) setStudyError("Some study sources could not be loaded. Retry when you are online.");
      setLoadingStudies(false);
    });
    return () => controller.abort();
  }, [activeBook, bookId, chapter, translationId]);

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
    setVersePopup(null);
    if (!preserveSearch) setSearchPage(null);
  }, [books]);

  const search = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = searchText.trim();
    if (!query) return;
    // A slow earlier query must never overwrite a newer one.
    searchControllerRef.current?.abort();
    const controller = new AbortController();
    searchControllerRef.current = controller;
    setSearching(true);
    setSearchError(null);
    try {
      const page = await apiGet<SearchPage>(
        `/api/v1/search?${new URLSearchParams({ q: query, limit: "20" })}`,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setSearchPage(page);
      if (page.type === "passage" && page.reference) {
        navigateToPassage(page.reference.book.id, page.reference.startChapter, page.reference.startVerse, true);
        setSearchOpen(false);
      }
    } catch (error) {
      if (isAbort(error)) return;
      setSearchError(messageOf(error));
      setSearchPage(null);
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  };

  const loadMoreSearchResults = async () => {
    if (!searchPage?.next || !searchText.trim()) return;
    searchControllerRef.current?.abort();
    const controller = new AbortController();
    searchControllerRef.current = controller;
    setSearchingMore(true);
    try {
      const page = await apiGet<SearchPage>(`/api/v1/search?${new URLSearchParams({
        q: searchText.trim(),
        limit: "20",
        after: searchPage.next,
      })}`, controller.signal);
      if (controller.signal.aborted) return;
      setSearchPage({ ...page, results: [...searchPage.results, ...page.results] });
    } catch (error) {
      if (isAbort(error)) return;
      setSearchError(messageOf(error));
    } finally {
      if (!controller.signal.aborted) setSearchingMore(false);
    }
  };

  useEffect(() => () => searchControllerRef.current?.abort(), []);

  const selectSearchResult = (result: SearchResult) => {
    setSearchOpen(false);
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
  const rightOpen = studyOpen || notesOpen;
  const paneShare = studyOpen && notesOpen ? Math.min(readerShare, BOTH_PANES_MAX_SHARE) : readerShare;
  const bookName = activeBook?.name ?? bookId;
  const notesKey = notesScope === "book"
    ? noteKey("book", bookId)
    : notesScope === "chapter"
      ? noteKey("chapter", bookId, chapter)
      : selectedVerse === null ? null : noteKey("verse", bookId, chapter, selectedVerse);
  const notesBody = notesKey ? notes[notesKey]?.body ?? "" : "";
  const notesLabel = notesScope === "book"
    ? bookName
    : notesScope === "chapter" ? `${bookName} ${chapter}` : `${bookName} ${chapter}:${selectedVerse ?? ""}`;
  const updateNoteBody = useCallback((body: string) => {
    if (notesKey) setNotes((current) => setNoteBody(current, notesKey, body));
  }, [notesKey]);
  const chapterIndex = chapters.indexOf(chapter);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      if (target?.closest('[role="combobox"], [role="listbox"], [role="separator"]')) return;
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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeBook, chapters, chapterIndex]);

  // These arrays feed memoized study panels. Keeping their identities stable is
  // what stops a note keystroke or a divider drag from re-parsing the commentary.
  const visibleCommentaries = useMemo(
    () => studies.commentaries
      .map((commentary) => ({
        ...commentary,
        payload: {
          entries: commentary.payload.entries.filter((entry) =>
            entryMatchesScopes(entry, [commentaryScope], selectedVerse),
          ),
        },
      }))
      .filter((commentary) => commentary.payload.entries.length > 0),
    [studies.commentaries, commentaryScope, selectedVerse],
  );
  const visibleIntroductions = useMemo(
    () => commentaryScope === "book" ? studies.introductions : [],
    [commentaryScope, studies.introductions],
  );

  // One comment type at a time; selecting a verse switches the default
  // chapter view to verse comments.
  useEffect(() => {
    if (selectedVerse !== null) {
      setCommentaryScope((current) => current === "chapter" ? "verse" : current);
    }
  }, [selectedVerse]);

  // NET stores note types (tn, sn, tc, map) in the notes module while the
  // Bible text only has numbers; join them by verse and caller number.
  const noteTypes = useMemo(() => {
    const types = new Map<string, string>();
    for (const footnote of studies.footnotes) {
      if (footnote.reference_verse === null || footnote.note_id === null) continue;
      const key = `${footnote.reference_verse}:${footnote.note_id}`;
      if (!types.has(key)) types.set(key, footnote.caller);
    }
    return types;
  }, [studies.footnotes]);

  // Markers next to a verse show that its popup has footnote or reference
  // content, even when the Bible text itself has no note callers.
  const verseMarkers = useMemo(() => {
    const markers = new Map<number, { notes: boolean; references: boolean }>();
    const ensure = (verse: number) => {
      let entry = markers.get(verse);
      if (!entry) {
        entry = { notes: false, references: false };
        markers.set(verse, entry);
      }
      return entry;
    };
    for (const footnote of studies.footnotes) {
      if (footnote.reference_verse === null) continue;
      // Verses with a visible superscript caller (NET) do not need an extra
      // marker; the popup is already reachable from the caller.
      const hasCaller = segmentsForVerse(passage, footnote.reference_verse).some(
        (segment) => segment.marker && noteTypes.has(`${footnote.reference_verse}:${segment.text}`),
      );
      if (hasCaller) continue;
      ensure(footnote.reference_verse).notes = true;
    }
    for (const reference of studies.references) ensure(reference.source_verse).references = true;
    for (const note of studies.referenceNotes) ensure(note.verse).references = true;
    return markers as ReadonlyMap<number, VerseMarkers>;
  }, [studies.footnotes, studies.references, studies.referenceNotes, passage, noteTypes]);

  const selectVerse = useCallback((verse: number) => {
    if (selectedVerse === verse) {
      setSelectedVerse(null);
      setVersePopup(null);
      setFocusedWord(null);
      return;
    }
    setSelectedVerse(verse);
    // In inline mode interlinear data is already visible, so only a popup with
    // notes or references is useful; in tap mode any details open it.
    const segments = segmentsForVerse(passage, verse);
    const markers = verseMarkers.get(verse);
    const hasNotes = Boolean(markers?.notes || markers?.references || segments.some((segment) => segment.marker));
    const hasInterlinear = segments.some((segment) => segment.word);
    if (hasNotes || (interlinearMode === "tap" && hasInterlinear)) {
      setFocusedWord(null);
      setVersePopup(verse);
    }
  }, [selectedVerse, passage, verseMarkers, interlinearMode]);

  const openVerse = useCallback((verse: number) => {
    setSelectedVerse(verse);
    setFocusedWord(null);
    setVersePopup(verse);
  }, []);

  const openWord = useCallback((verse: number, word: BibleWord) => {
    setSelectedVerse(verse);
    setFocusedWord(word);
    setVersePopup(verse);
  }, []);

  const popupWords = useMemo(() => {
    if (focusedWord) return [focusedWord];
    return segmentsForVerse(passage, versePopup ?? -1).flatMap((segment) => segment.word ? [segment.word] : []);
  }, [passage, versePopup, focusedWord]);
  const popupFootnotes = useMemo(
    () => versePopup === null
      ? []
      : studies.footnotes.filter((note) => note.reference_verse === null || note.reference_verse === versePopup),
    [studies.footnotes, versePopup],
  );
  const popupReferences = useMemo(
    () => versePopup === null ? [] : studies.references.filter((reference) => reference.source_verse === versePopup),
    [studies.references, versePopup],
  );
  const popupReferenceNotes = useMemo(
    () => versePopup === null ? [] : studies.referenceNotes.filter((note) => note.verse === versePopup),
    [studies.referenceNotes, versePopup],
  );

  const clampShare = (value: number) => Math.min(READER_SHARE_RANGE.max, Math.max(READER_SHARE_RANGE.min, value));
  const effectiveShare = (share: number) => studyOpen && notesOpen ? Math.min(share, BOTH_PANES_MAX_SHARE) : share;

  const dividerRef = useRef<HTMLDivElement>(null);
  const pendingShareRef = useRef(readerShare);
  const frameRef = useRef<number | null>(null);

  const stopFrame = () => {
    if (frameRef.current !== null) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
  };

  // During a drag the grid is updated straight through CSS variables. Committing
  // React state on every pointer move would re-render the entire reader.
  const paintShare = (share: number) => {
    const split = splitRef.current;
    if (!split) return;
    const paneShare = effectiveShare(share);
    split.style.setProperty("--reader-fr", `${paneShare}fr`);
    split.style.setProperty("--study-fr", `${100 - paneShare}fr`);
    dividerRef.current?.setAttribute("aria-valuenow", String(paneShare));
  };

  useEffect(() => () => stopFrame(), []);

  const dragDivider = (event: ReactPointerEvent<HTMLDivElement>) => {
    const split = splitRef.current;
    if (!draggingRef.current || !split) return;
    const bounds = split.getBoundingClientRect();
    const handleWidth = event.currentTarget.offsetWidth;
    const readerWidth = event.clientX - bounds.left - handleWidth / 2;
    pendingShareRef.current = clampShare(Math.round((readerWidth / (bounds.width - handleWidth)) * 100));
    if (frameRef.current === null) {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null;
        paintShare(pendingShareRef.current);
      });
    }
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    stopFrame();
    paintShare(pendingShareRef.current);
    setReaderShare(pendingShareRef.current);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const nudgeDivider = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") pendingShareRef.current = clampShare(pendingShareRef.current - 2);
    else if (event.key === "ArrowRight") pendingShareRef.current = clampShare(pendingShareRef.current + 2);
    else return;
    stopFrame();
    setReaderShare(pendingShareRef.current);
    event.preventDefault();
  };

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  return (
    <div className="flex min-h-dvh flex-col min-[900px]:h-dvh">
      <a
        href="#reader"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Skip to Bible passage
      </a>

      <header className="sticky top-0 z-20 border-b border-border/70 bg-background/90 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 sm:px-4 xl:px-6">
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <BookOpen className="size-4" aria-hidden="true" />
            </div>
            <h1 className="font-serif text-base leading-tight font-semibold whitespace-nowrap">Study Bible</h1>
          </div>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:flex-none">
            <Select value={translationId} onValueChange={changeTranslation} disabled={!library?.translations.length}>
              <SelectTrigger aria-label="Translation" className="w-full min-w-0 sm:w-48">
                <SelectValue placeholder="Loading translations..." />
              </SelectTrigger>
              <SelectContent>
                {(library?.translations ?? []).map((translation) => (
                  <SelectItem key={translation.id} value={translation.id}>{translation.title}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={books.some((book) => book.id === bookId) ? bookId : ""}
              onValueChange={changeBook}
              disabled={!books.length}
            >
              <SelectTrigger aria-label="Book" className="min-w-0 flex-1 sm:w-48 sm:flex-none">
                <SelectValue placeholder="Loading books..." />
              </SelectTrigger>
              <SelectContent>
                {books.map((book) => <SelectItem key={book.id} value={book.id}>{book.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select
              value={chapters.includes(chapter) ? String(chapter) : ""}
              onValueChange={(value) => {
                setChapter(Number(value));
                setSelectedVerse(null);
              }}
              disabled={!chapters.length}
            >
              <SelectTrigger aria-label="Chapter" className="w-20 shrink-0">
                <SelectValue placeholder="?" />
              </SelectTrigger>
              <SelectContent>
                {chapters.map((number) => <SelectItem key={number} value={String(number)}>{number}</SelectItem>)}
              </SelectContent>
            </Select>
            <div className="flex shrink-0 gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous chapter"
                disabled={chapterIndex <= 0}
                onClick={() => setChapter(chapters[chapterIndex - 1]!)}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next chapter"
                disabled={chapterIndex < 0 || chapterIndex >= chapters.length - 1}
                onClick={() => setChapter(chapters[chapterIndex + 1]!)}
              >
                <ChevronRight />
              </Button>
            </div>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button
            variant={studyOpen ? "secondary" : "outline"}
            size="icon"
            aria-label="Commentary pane"
            aria-pressed={studyOpen}
            title="Show or hide the commentary pane"
            onClick={() => setStudyOpen((open) => !open)}
          >
            <PanelRight />
          </Button>
          <Button
            variant={notesOpen ? "secondary" : "outline"}
            size="icon"
            aria-label="Notes pane"
            aria-pressed={notesOpen}
            title="Show or hide the notes pane"
            onClick={() => setNotesOpen((open) => !open)}
          >
            <NotebookPen />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Settings"
            title="Reading settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings />
          </Button>
          <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="icon" aria-label="Search">
                <Search />
              </Button>
            </DialogTrigger>
            <DialogContent className="flex max-h-[80dvh] flex-col gap-4 sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle className="font-serif text-lg">Search the library</DialogTitle>
                <DialogDescription>Find a passage, phrase, or Strong&rsquo;s number.</DialogDescription>
              </DialogHeader>
              <form onSubmit={(event) => void search(event)} className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-primary" aria-hidden="true" />
                  <Input
                    className="h-10 pl-9"
                    value={searchText}
                    onChange={(event) => setSearchText(event.target.value)}
                    placeholder="Search a passage, phrase, or Strong's number…"
                    aria-label="Search passages, phrases, and Strong's numbers"
                    autoComplete="off"
                  />
                </div>
                <Button type="submit" disabled={searching || !searchText.trim()} className="h-10">
                  {searching ? "Searching…" : "Search"}
                </Button>
              </form>
              {searchError && (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{searchError}</AlertDescription>
                </Alert>
              )}
              {searchPage && (
                <section aria-label="Search results" className="grid min-h-0 gap-1 overflow-y-auto border-t pt-3">
                  <div className="flex items-center justify-between gap-3 pb-1">
                    <h3 className="font-serif text-base font-medium">
                      {searchPage.type === "strong-number" ? `Strong's ${searchPage.code}` : "Search results"}
                    </h3>
                    <span className="text-xs text-muted-foreground">
                      {searchPage.results.length}{searchPage.hasMore ? "+" : ""} results
                    </span>
                  </div>
                  {searchPage.results.length === 0 && (
                    <p className="py-4 text-center text-sm text-muted-foreground">No matching public results.</p>
                  )}
                  {searchPage.results.map((result) => (
                    <button
                      type="button"
                      key={result.documentId ?? `${result.code}:${result.bookId}:${result.chapter}:${result.verse}:${result.position}`}
                      onClick={() => selectSearchResult(result)}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <Badge variant="outline" className="w-24 shrink-0 justify-center text-[0.65rem] text-gold uppercase">
                        {formatKind(result.kind ?? (result.code ? "interlinear" : "result"))}
                      </Badge>
                      <span className="grid min-w-0 gap-0.5">
                        <strong className="truncate text-sm text-green-strong">{result.title ?? searchResultTitle(result)}</strong>
                        <span className="truncate text-xs text-muted-foreground">
                          {result.snippet ?? result.body ?? result.text ?? result.gloss ?? ""}
                        </span>
                      </span>
                      <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  ))}
                  {searchPage.next && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mx-auto mt-1"
                      onClick={() => void loadMoreSearchResults()}
                      disabled={searchingMore}
                    >
                      {searchingMore ? "Loading…" : "Load more results"}
                    </Button>
                  )}
                </section>
              )}
            </DialogContent>
          </Dialog>
            <Badge variant="outline" className="gap-1.5 px-2.5 py-1 text-muted-foreground">
              {online ? <Wifi aria-hidden="true" /> : <WifiOff aria-hidden="true" />}
              {online ? "Online" : "Offline"}
            </Badge>
            {installPrompt && (
              <Button variant="outline" size="sm" onClick={() => void installApp()}>
                <Download aria-hidden="true" />
                <span className="hidden sm:inline">Install app</span>
                <span className="sm:hidden">Install</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col gap-3 px-3 pb-4 sm:px-4 xl:px-6">
        {notice && (
          <Alert role="status" className="flex items-start justify-between gap-3">
            <AlertDescription className="text-foreground">{notice}</AlertDescription>
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss message" onClick={() => setNotice(null)}>
              <X />
            </Button>
          </Alert>
        )}

        <div
          ref={splitRef}
          className={cn(
            "grid min-h-0 flex-1 gap-3",
            "min-[900px]:min-h-[30rem] min-[900px]:gap-0 min-[900px]:grid-rows-[minmax(0,1fr)]",
            rightOpen
              ? "min-[900px]:grid-cols-[minmax(0,var(--reader-fr))_0.75rem_minmax(0,var(--study-fr))]"
              : "min-[900px]:grid-cols-[minmax(0,1fr)]",
          )}
          style={{ "--reader-fr": `${paneShare}fr`, "--study-fr": `${100 - paneShare}fr` } as CSSProperties}
        >
          <article
            id="reader"
            aria-labelledby="passage-title"
            className={cn(PANEL_CARD, "overflow-hidden max-[899px]:h-dvh", SECTION_FULL_SCREEN)}
          >
            {/* The passage scrolls; the verse popup is a fixed footer of this
                pane so it is always visible when opened. */}
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {loadingPassage && (
              <div role="status" aria-live="polite" className="grid gap-3">
                <span className="sr-only">Opening your passage…</span>
                <Skeleton className="h-10 w-2/3" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-11/12" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-4/5" />
              </div>
            )}
            {passageError && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{passageError}</AlertDescription>
              </Alert>
            )}
            {!loadingPassage && !passageError && passage && (
              <>
                <header className="mb-5 border-b pb-3">
                  <h2 id="passage-title" className="font-bible text-4xl leading-tight font-medium tracking-tight text-[#25392e] sm:text-5xl">
                    {passage.payload.bookName} <span className="text-gold">{passage.payload.chapter}</span>
                  </h2>
                  <div className="mt-1.5 flex min-h-8 items-center justify-between gap-3">
                    <p className="text-sm text-muted-foreground">Tap a verse to focus the study sources.</p>
                    {selectedVerse !== null && (
                      <Button variant="ghost" size="sm" onClick={() => setSelectedVerse(null)}>
                        Clear verse selection
                      </Button>
                    )}
                  </div>
                </header>
                <PassageReader
                  payload={passage.payload}
                  selectedVerse={selectedVerse}
                  interlinearMode={interlinearMode}
                  layout={bibleLayout}
                  verseMarkers={verseMarkers}
                  noteTypes={noteTypes}
                  onSelectVerse={selectVerse}
                  onOpenVerse={openVerse}
                  onOpenWord={openWord}
                />
                {passage.attribution && (
                  <p className="mt-3 font-sans text-[0.68rem] leading-normal text-muted-foreground">{passage.attribution}</p>
                )}
              </>
            )}
            {!library && !notice && (
              <p role="status" className="py-6 text-center text-sm text-muted-foreground">Connecting to the public library…</p>
            )}
            </div>
            {versePopup !== null && passage && (
              <VersePopup
                verse={versePopup}
                bookName={activeBook?.name ?? passage.payload.bookName}
                chapter={chapter}
                words={popupWords}
                footnotes={popupFootnotes}
                references={popupReferences}
                referenceNotes={popupReferenceNotes}
                preferNotes={interlinearMode === "inline"}
                onClose={() => {
                  setVersePopup(null);
                  setFocusedWord(null);
                }}
              />
            )}
          </article>

          {rightOpen && (
          <div
            ref={dividerRef}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Bible and study panes"
            aria-valuemin={READER_SHARE_RANGE.min}
            aria-valuemax={READER_SHARE_RANGE.max}
            aria-valuenow={paneShare}
            tabIndex={0}
            onPointerDown={(event) => {
              pendingShareRef.current = readerShare;
              draggingRef.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={dragDivider}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={nudgeDivider}
            className="group hidden w-3 cursor-col-resize touch-none items-center justify-center rounded outline-none min-[900px]:flex"
          >
            <span className="h-14 w-1 rounded-full bg-border transition-colors group-hover:bg-primary group-focus-visible:bg-primary group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50 group-active:bg-primary" />
          </div>
          )}
          {rightOpen && (
          <div className={cn("grid min-h-0 min-w-0 gap-3 min-[900px]:grid-rows-[minmax(0,1fr)]", studyOpen && notesOpen && "min-[900px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]")}>
          {studyOpen && (
          <aside aria-label="Study sources" className={cn(PANEL_CARD, SECTION_FULL_SCREEN)}>
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[0.68rem] font-bold tracking-[0.11em] text-muted-foreground uppercase">
                  {selectedVerse ? `Verse ${selectedVerse}` : `${activeBook?.name ?? "Passage"} ${chapter}`}
                </p>
                <h2 className="font-serif text-lg font-medium">Study sources</h2>
              </div>
              {loadingStudies && (
                <span
                  role="status"
                  aria-label="Loading study sources"
                  className="size-4 animate-spin rounded-full border-2 border-border border-t-primary"
                />
              )}
            </div>

            {studyError && (
              <Alert role="status" className="mb-3">
                <AlertDescription>{studyError}</AlertDescription>
              </Alert>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto pr-1 max-[899px]:overflow-visible">
              <CommentaryPanel
                commentaries={visibleCommentaries}
                introductions={visibleIntroductions}
                sourcesById={sourcesById}
                selectedVerse={selectedVerse}
                scope={commentaryScope}
                onScopeChange={setCommentaryScope}
              />
            </div>
          </aside>
          )}
          {notesOpen && (
          <aside aria-label="Notes" className={cn(PANEL_CARD, SECTION_FULL_SCREEN)}>
            <NotesPanel
              label={notesLabel}
              scope={notesScope}
              onScopeChange={setNotesScope}
              verseSelected={selectedVerse !== null}
              body={notesBody}
              onBodyChange={updateNoteBody}
              mode={notesMode}
              onModeChange={setNotesMode}
            />
          </aside>
          )}
          </div>
          )}
        </div>

        <footer className="flex flex-col gap-1 px-1 pt-2 pb-1 text-xs text-muted-foreground sm:flex-row sm:justify-between sm:gap-4">
          <span>Study sources · private notes stay on your device</span>
          <span>{online ? "Reading can continue with cached chapters when offline." : "Showing any passages cached on this device."}</span>
        </footer>
      </main>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        interlinearMode={interlinearMode}
        onInterlinearModeChange={setInterlinearMode}
        bibleLayout={bibleLayout}
        onBibleLayoutChange={setBibleLayout}
        onManageModules={() => {
          setSettingsOpen(false);
          setModulesOpen(true);
        }}
      />
      <ModuleManager open={modulesOpen} onOpenChange={setModulesOpen} />
    </div>
  );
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
