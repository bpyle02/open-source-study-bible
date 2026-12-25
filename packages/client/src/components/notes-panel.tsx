import { Eye, Pencil } from "lucide-react";
import { Markdown } from "./markdown.js";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { NoteScope } from "../lib/notes.js";

export type NotesMode = "edit" | "preview";

const NOTE_SCOPES: readonly { readonly id: NoteScope; readonly label: string }[] = [
  { id: "book", label: "Book" },
  { id: "chapter", label: "Chapter" },
  { id: "verse", label: "Verse" },
];

export function NotesPanel({
  label,
  scope,
  onScopeChange,
  verseSelected,
  body,
  onBodyChange,
  mode,
  onModeChange,
}: {
  readonly label: string;
  readonly scope: NoteScope;
  readonly onScopeChange: (scope: NoteScope) => void;
  readonly verseSelected: boolean;
  readonly body: string;
  readonly onBodyChange: (body: string) => void;
  readonly mode: NotesMode;
  readonly onModeChange: (mode: NotesMode) => void;
}) {
  const needsVerse = scope === "verse" && !verseSelected;
  return (
    <>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.68rem] font-bold tracking-[0.11em] text-muted-foreground uppercase">Your notes</p>
          <h2 className="truncate font-serif text-lg font-medium">{label}</h2>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => onModeChange(mode === "edit" ? "preview" : "edit")}
          disabled={needsVerse}
        >
          {mode === "edit" ? <Eye aria-hidden="true" /> : <Pencil aria-hidden="true" />}
          {mode === "edit" ? "Preview" : "Edit"}
        </Button>
      </div>

      <Tabs value={scope} onValueChange={(value) => onScopeChange(value as NoteScope)} className="mb-3">
        <TabsList variant="line" aria-label="Note type" className="w-full justify-start border-b">
          {NOTE_SCOPES.map((item) => (
            <TabsTrigger key={item.id} value={item.id} className="flex-none px-2.5">
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {needsVerse && (
        <p className="py-6 text-center text-sm leading-relaxed text-muted-foreground">
          Click a verse in the Bible to write a verse note.
        </p>
      )}

      {!needsVerse && mode === "edit" && (
        <Textarea
          aria-label={`${label} notes in Markdown`}
          value={body}
          onChange={(event) => onBodyChange(event.target.value)}
          placeholder="Write your notes in Markdown. Use # for headings, - for lists, **bold**, and *italics*."
          className="min-h-0 flex-1 resize-none font-sans text-sm leading-relaxed"
        />
      )}

      {!needsVerse && mode === "preview" && (
        <div className="markdown-body min-h-0 flex-1 overflow-y-auto">
          {body.trim() ? <Markdown>{body}</Markdown> : (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing to preview yet.</p>
          )}
        </div>
      )}

      <p className="mt-3 text-[0.7rem] leading-normal text-muted-foreground">
        Notes save automatically in this browser. They are not uploaded or shared.
      </p>
    </>
  );
}
