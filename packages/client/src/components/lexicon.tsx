import { useEffect, useState } from "react";
import { loadLexicon } from "../lib/lexicon.js";
import { Markdown } from "./markdown.js";
import type { LexiconEntry } from "../api.js";
import { cn } from "@/lib/utils";

function normalizeCodes(codes: readonly string[]): string[] {
  return [...new Set(codes.map((code) => code.trim().toUpperCase()).filter((code) => /^[HG]\d+$/.test(code)))].sort();
}

/** Loads every distinct dictionary code and keeps the results by code. */
export function useLexicon(codes: readonly string[]): Readonly<Record<string, readonly LexiconEntry[]>> {
  const key = normalizeCodes(codes).join(",");
  const [entries, setEntries] = useState<Record<string, readonly LexiconEntry[]>>({});

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    Promise.allSettled(
      key.split(",").map(async (code) => [code, await loadLexicon(code, controller.signal)] as const),
    ).then((results) => {
      if (controller.signal.aborted) return;
      const next: Record<string, readonly LexiconEntry[]> = {};
      for (const result of results) {
        if (result.status === "fulfilled") next[result.value[0]] = result.value[1];
      }
      setEntries(next);
    });
    return () => controller.abort();
  }, [key]);

  return entries;
}

/**
 * Full dictionary text for a word. Used inside the verse popup, where block
 * content is allowed.
 */
export function LexiconDefinitions({ codes }: { readonly codes: readonly string[] }) {
  const entries = useLexicon(codes);
  const groups = Object.entries(entries).filter(([, list]) => list.length > 0);
  if (groups.length === 0) return null;
  return (
    <div className="grid gap-1.5 border-t pt-2">
      <p className="text-[0.66rem] font-bold tracking-[0.08em] text-muted-foreground uppercase">Dictionary</p>
      {groups.map(([code, list], groupIndex) => list.map((entry) => (
        <details
          key={`${code}-${entry.source_id}`}
          className="rounded-md border bg-muted/30 px-2 py-1.5"
          open={groupIndex === 0}
        >
          <summary className="cursor-pointer text-xs font-semibold text-green-strong">
            {code} · {entry.title}
          </summary>
          <div className="markdown-body mt-1 max-h-56 overflow-y-auto">
            <Markdown>{entry.definition}</Markdown>
          </div>
        </details>
      )))}
    </div>
  );
}

/**
 * A Strong's or morphology code with a definition preview on hover, focus, or
 * tap. Kept to inline elements so it is valid inside Bible paragraphs.
 */
export function StrongsBadge({ code, className }: { readonly code: string; readonly className?: string }) {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<readonly LexiconEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  const show = () => {
    setOpen(true);
    if (entries !== null || failed) return;
    loadLexicon(code)
      .then(setEntries)
      .catch(() => setFailed(true));
  };

  return (
    <span
      className="relative inline-block"
      onMouseEnter={show}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`Strong's ${code} definition`}
        aria-expanded={open}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={() => {
          if (open) setOpen(false);
          else show();
        }}
        className={cn(
          "rounded-full border border-border bg-secondary px-1.5 py-0.5 text-[0.65rem] font-semibold text-secondary-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
          className,
        )}
      >
        {code}
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-0 z-50 mb-1 block max-h-64 w-80 max-w-[80vw] overflow-y-auto rounded-lg border border-border bg-popover p-2.5 text-left text-popover-foreground shadow-lg"
        >
          {entries === null && !failed && <span className="text-xs text-muted-foreground">Loading definition…</span>}
          {failed && <span className="text-xs text-muted-foreground">Definition unavailable.</span>}
          {entries?.length === 0 && <span className="text-xs text-muted-foreground">No definition for {code}.</span>}
          {entries?.map((entry) => (
            <span key={entry.source_id} className="mb-1.5 block last:mb-0">
              <span className="mb-0.5 block text-[0.66rem] font-semibold text-green-strong">{entry.title}</span>
              <span className="block text-xs leading-relaxed whitespace-pre-wrap text-foreground/80">
                {markdownPreview(entry.definition)}
              </span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/** Small plain-text rendering for the inline hover card. */
function markdownPreview(markdown: string): string {
  const stripped = markdown
    .replace(/\r/g, "")
    .replace(/\*\*|__/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // Lexicon text contains HTML entities such as &alpha;. A detached textarea
  // decodes them without inserting any markup into the page.
  const decoder = document.createElement("textarea");
  decoder.innerHTML = stripped;
  return decoder.value;
}
