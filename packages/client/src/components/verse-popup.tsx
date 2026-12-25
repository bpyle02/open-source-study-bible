import { BookMarked, Languages, StickyNote, X } from "lucide-react";
import { Markdown } from "./markdown.js";
import { LexiconDefinitions, StrongsBadge } from "./lexicon.js";
import { languageTag, wordLanguage } from "./passage-reader.js";
import type {
  BibleWord,
  CrossReferenceNote,
  CrossReferenceResult,
  FootnoteResult,
} from "../api.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function VersePopup({
  verse,
  bookName,
  chapter,
  words,
  footnotes,
  references,
  referenceNotes,
  preferNotes = false,
  onClose,
}: {
  readonly verse: number | null;
  readonly bookName: string;
  readonly chapter: number;
  readonly words: readonly BibleWord[];
  readonly footnotes: readonly FootnoteResult[];
  readonly references: readonly CrossReferenceResult[];
  readonly referenceNotes: readonly CrossReferenceNote[];
  /** In inline interlinear mode, open on the notes/references instead. */
  readonly preferNotes?: boolean;
  readonly onClose: () => void;
}) {
  if (verse === null) return null;
  const defaultTab = preferNotes && footnotes.length > 0
    ? "footnotes"
    : preferNotes && references.length + referenceNotes.length > 0
      ? "references"
      : words.length > 0
        ? "interlinear"
        : footnotes.length > 0
          ? "footnotes"
          : "references";

  return (
    <section
      aria-label="Verse details"
      className="z-10 mt-3 flex max-h-[48dvh] flex-none flex-col gap-3 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-lg"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-serif text-lg font-medium text-green-strong">{bookName} {chapter}:{verse}</h2>
          <p className="text-xs text-muted-foreground">Interlinear words, footnotes, and cross-references for this verse.</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close verse details" onClick={onClose}>
          <X />
        </Button>
      </div>

      <Tabs key={`${bookName}-${chapter}-${verse}`} defaultValue={defaultTab} className="flex min-h-0 flex-1 flex-col gap-3">
        <TabsList variant="line" aria-label="Verse details" className="w-full justify-start overflow-x-auto border-b">
          <TabsTrigger value="interlinear" className="flex-none px-2.5">
            <Languages aria-hidden="true" />
            Interlinear
            {words.length > 0 && <Count value={words.length} />}
          </TabsTrigger>
          <TabsTrigger value="footnotes" className="flex-none px-2.5">
            <StickyNote aria-hidden="true" />
            Footnotes
            {footnotes.length > 0 && <Count value={footnotes.length} />}
          </TabsTrigger>
          <TabsTrigger value="references" className="flex-none px-2.5">
            <BookMarked aria-hidden="true" />
            References
            {references.length + referenceNotes.length > 0 && <Count value={references.length + referenceNotes.length} />}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="interlinear" className="min-h-0 flex-1 overflow-y-auto pr-1">
          {words.length === 0
            ? <Empty text="No original-language data for this verse in the selected translation." />
            : (
              <div className="grid gap-2">
                {words.map((word, index) => <WordCard key={`${word.text}-${index}`} word={word} />)}
              </div>
            )}
        </TabsContent>

        <TabsContent value="footnotes" className="min-h-0 flex-1 overflow-y-auto pr-1">
          {footnotes.length === 0 && <Empty text="No footnotes for this verse in the selected Bible." />}
          <div className="grid gap-2">
            {footnotes.map((footnote) => (
              <article key={footnote.id} className="rounded-lg border bg-card p-3">
                <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="secondary">{footnote.caller || "Note"}</Badge>
                  {footnote.attribution && <span className="truncate">{footnote.attribution}</span>}
                </div>
                <div className="markdown-body">
                  <Markdown>{footnote.body}</Markdown>
                </div>
              </article>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="references" className="min-h-0 flex-1 overflow-y-auto pr-1">
          {references.length === 0 && referenceNotes.length === 0 && <Empty text="No cross-references for this verse." />}
          <div className="grid gap-2">
            {references.length > 0 && (
              <ul className="grid gap-1.5 rounded-lg border bg-card p-3 text-sm">
                {references.map((reference) => (
                  <li key={reference.id} className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-primary">{reference.target_label}</span>
                    {reference.attribution && (
                      <span className="text-[0.68rem] text-muted-foreground">{reference.attribution}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {referenceNotes.map((note) => (
              <article key={note.id} className="rounded-lg border bg-card p-3">
                <h4 className="mb-1 font-serif text-sm font-medium text-green-strong">{note.title}</h4>
                <div className="markdown-body">
                  <Markdown>{note.body}</Markdown>
                </div>
              </article>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}

function Count({ value }: { readonly value: number }) {
  return <span className="rounded-full bg-muted px-1.5 text-[0.65rem] font-semibold text-muted-foreground">{value}</span>;
}

function WordCard({ word }: { readonly word: BibleWord }) {
  const language = wordLanguage(word);
  return (
    <article className="grid gap-1 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {word.original && (
          <strong
            className="font-bible text-xl font-normal text-[#6d4c2f]"
            lang={languageTag(language)}
            dir={language === "Hebrew" ? "rtl" : undefined}
          >
            {word.original}
          </strong>
        )}
        {word.transliteration && <span className="text-sm italic text-muted-foreground">{word.transliteration}</span>}
        <span className="text-sm font-medium text-green-strong">{word.text}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {word.strongs.map((code) => <StrongsBadge key={code} code={code} />)}
        {word.morphology && (/^[HG]\d+$/.test(word.morphology)
          ? <StrongsBadge code={word.morphology} />
          : <span className="text-muted-foreground">{word.morphology}</span>)}
        {language && <span className="ml-auto text-[0.68rem] text-muted-foreground">{language}</span>}
      </div>
      <LexiconDefinitions
        codes={[
          ...word.strongs,
          ...(word.morphology && /^[HG]\d+$/.test(word.morphology) ? [word.morphology] : []),
        ]}
      />
    </article>
  );
}

function Empty({ text }: { readonly text: string }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{text}</p>;
}
