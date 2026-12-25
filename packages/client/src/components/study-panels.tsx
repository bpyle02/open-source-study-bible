import { memo, useState, type ReactNode } from "react";
import { Markdown } from "./markdown.js";
import type {
  BookIntroductionResult,
  CommentaryResult,
  LibrarySource,
  SearchResult,
} from "../api.js";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  COMMENTARY_SCOPES,
  commentaryEmptyText,
  entryLabel,
  type CommentaryScope,
} from "../lib/commentary.js";

export const CommentaryPanel = memo(function CommentaryPanel({
  commentaries,
  introductions,
  sourcesById,
  selectedVerse,
  scope,
  onScopeChange,
}: {
  readonly commentaries: readonly CommentaryResult[];
  readonly introductions: readonly BookIntroductionResult[];
  readonly sourcesById: ReadonlyMap<string, LibrarySource>;
  readonly selectedVerse: number | null;
  readonly scope: CommentaryScope;
  readonly onScopeChange: (scope: CommentaryScope) => void;
}) {
  const hasContent = introductions.length > 0 || commentaries.length > 0;
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Commentary types" className="flex flex-wrap gap-2">
        {COMMENTARY_SCOPES.map((scopeOption) => {
          const pressed = scope === scopeOption.id;
          return (
            <button
              key={scopeOption.id}
              type="button"
              aria-pressed={pressed}
              onClick={() => onScopeChange(scopeOption.id)}
              className={cn(
                "min-h-9 rounded-full border px-3.5 text-xs font-semibold transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                pressed
                  ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90"
                  : "border-input bg-card text-primary hover:bg-secondary",
              )}
            >
              {scopeOption.label} comments
            </button>
          );
        })}
      </div>

      {!hasContent && <EmptyState text={commentaryEmptyText([scope], selectedVerse)} />}

      {hasContent && (
        <div className="grid gap-3">
          {introductions.map((introduction) => (
            <SourceCard
              key={`introduction-${introduction.source_id}`}
              title={introduction.title}
              subtitle={introduction.author}
              pill="Book comment"
              attribution={introduction.attribution}
              collapsible
              defaultOpen
            >
              <div className="markdown-body">
                <p className="text-xs text-muted-foreground">{introduction.book_id} introduction</p>
                <Markdown>{introduction.body}</Markdown>
              </div>
            </SourceCard>
          ))}
          {commentaries.map((commentary) => {
            const source = sourcesById.get(commentary.source_id);
            return (
              <SourceCard
                key={commentary.source_id}
                title={commentary.title}
                subtitle={commentary.author}
                pill={`${commentary.payload.entries.length} entries`}
                attribution={commentary.attribution ?? source?.attribution ?? null}
                collapsible
                defaultOpen
              >
                {commentary.payload.entries.map((entry, index) => (
                  <div
                    className="markdown-body border-t border-border/70 pt-3 first:border-t-0 first:pt-0"
                    key={`${commentary.source_id}-${index}`}
                  >
                    <p className="text-xs font-semibold text-muted-foreground">{entryLabel(entry)}</p>
                    <Markdown>{entry.text}</Markdown>
                  </div>
                ))}
              </SourceCard>
            );
          })}
        </div>
      )}
    </div>
  );
});

export function EmptyState({ text }: { readonly text: string }) {
  return <p className="py-6 text-center text-sm leading-relaxed text-muted-foreground">{text}</p>;
}

export function searchResultTitle(result: SearchResult): string {
  if (!result.bookId || !result.chapter || !result.verse) return result.documentId ?? "Search result";
  return `${result.code ?? "Strong’s number"} — ${result.bookId} ${result.chapter}:${result.verse}`;
}

function SourceCard({
  title,
  subtitle,
  pill,
  attribution,
  children,
  collapsible = false,
  defaultOpen = true,
}: {
  readonly title?: string;
  readonly subtitle?: string;
  readonly pill?: string;
  readonly attribution?: string | null;
  readonly children: ReactNode;
  readonly collapsible?: boolean;
  readonly defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  const header = (title || pill) && (
    <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-x-3 gap-y-1 px-4">
      <div className="flex min-w-0 items-start gap-2">
        {collapsible && (
          <span
            aria-hidden="true"
            className={cn(
              "mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border border-border/70 text-xs leading-none text-muted-foreground transition-transform",
              open ? "rotate-90" : "rotate-0",
            )}
          >
            ▸
          </span>
        )}
        <div className="min-w-0">
          {title && <CardTitle className="font-serif text-base font-medium text-green-strong">{title}</CardTitle>}
          {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {pill && <Badge variant="secondary" className="shrink-0 whitespace-nowrap">{pill}</Badge>}
    </CardHeader>
  );

  return (
    <Card className="gap-3 rounded-xl border-border/80 bg-card py-4 shadow-none">
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="w-full text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {header}
        </button>
      ) : (
        header
      )}
      {(!collapsible || open) && (
        <CardContent className="grid gap-2 px-4">
          {children}
          {attribution && <p className="text-[0.7rem] leading-normal text-muted-foreground">{attribution}</p>}
        </CardContent>
      )}
    </Card>
  );
}
