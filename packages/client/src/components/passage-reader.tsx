import { memo } from "react";
import { cn } from "@/lib/utils";
import { StrongsBadge } from "./lexicon.js";
import type { BibleChapterPayload, BibleSegment, BibleVerse, BibleWord } from "../api.js";

export type InterlinearMode = "tap" | "inline";
export type BibleLayout = "paragraph" | "verse";

export interface VerseMarkers {
  readonly notes: boolean;
  readonly references: boolean;
}

export function wordLanguage(word: BibleWord): "Hebrew" | "Greek" | null {
  const code = word.strongs[0] ?? word.morphology ?? "";
  if (/^H/i.test(code)) return "Hebrew";
  if (/^G/i.test(code)) return "Greek";
  if (/[\u0590-\u05ff]/.test(word.original ?? "")) return "Hebrew";
  if (/[\u0370-\u03ff]/.test(word.original ?? "")) return "Greek";
  return null;
}

export function languageTag(language: "Hebrew" | "Greek" | null): string | undefined {
  return language === "Hebrew" ? "he" : language === "Greek" ? "el" : undefined;
}

export const PassageReader = memo(function PassageReader({
  payload,
  selectedVerse,
  interlinearMode,
  layout,
  verseMarkers,
  noteTypes,
  onSelectVerse,
  onOpenVerse,
  onOpenWord,
}: {
  readonly payload: BibleChapterPayload;
  readonly selectedVerse: number | null;
  readonly interlinearMode: InterlinearMode;
  readonly layout: BibleLayout;
  readonly verseMarkers: ReadonlyMap<number, VerseMarkers>;
  /** `verse:noteNumber` to note type code (tn, sn, tc, map). */
  readonly noteTypes: ReadonlyMap<string, string>;
  readonly onSelectVerse: (verse: number) => void;
  readonly onOpenVerse: (verse: number) => void;
  readonly onOpenWord: (verse: number, word: BibleWord) => void;
}) {
  return (
    <div data-layout={layout} className="font-bible text-[clamp(1rem,1.5vw,1.15rem)] leading-[1.9] text-[#313a34]">
      {payload.blocks.map((block, blockIndex) => block.type === "heading" ? (
        <h3
          key={`heading-${blockIndex}`}
          className="mt-6 mb-1 font-sans text-xs font-bold tracking-[0.08em] text-[#58715f] uppercase"
        >
          {block.text}
        </h3>
      ) : layout === "verse" ? (
        (block.verses ?? []).map((verse) => (
          <p className="my-2" key={`verse-${verse.number}`}>
            <Verse
              verse={verse}
              selected={selectedVerse === verse.number}
              markers={verseMarkers.get(verse.number)}
              noteTypes={noteTypes}
              interlinearMode={interlinearMode}
              onSelectVerse={onSelectVerse}
              onOpenVerse={onOpenVerse}
              onOpenWord={onOpenWord}
            />
          </p>
        ))
      ) : (
        <p className="my-1 mb-4" key={`paragraph-${blockIndex}`}>
          {(block.verses ?? []).map((verse) => (
            <Verse
              key={verse.number}
              verse={verse}
              selected={selectedVerse === verse.number}
              markers={verseMarkers.get(verse.number)}
              noteTypes={noteTypes}
              interlinearMode={interlinearMode}
              onSelectVerse={onSelectVerse}
              onOpenVerse={onOpenVerse}
              onOpenWord={onOpenWord}
            />
          ))}
        </p>
      ))}
    </div>
  );
});

function Verse({
  verse,
  selected,
  markers,
  noteTypes,
  interlinearMode,
  onSelectVerse,
  onOpenVerse,
  onOpenWord,
}: {
  readonly verse: BibleVerse;
  readonly selected: boolean;
  readonly markers: VerseMarkers | undefined;
  readonly noteTypes: ReadonlyMap<string, string>;
  readonly interlinearMode: InterlinearMode;
  readonly onSelectVerse: (verse: number) => void;
  readonly onOpenVerse: (verse: number) => void;
  readonly onOpenWord: (verse: number, word: BibleWord) => void;
}) {
  return (
    <span
      data-verse={verse.number}
      onClick={() => onSelectVerse(verse.number)}
      className={cn(
        "cursor-pointer rounded px-0.5 transition-colors",
        selected
          ? "bg-[#e8efe7] ring-1 ring-[#6d8b72]/40"
          : "hover:bg-[#f3f0e3]",
      )}
    >
      <button
        type="button"
        aria-pressed={selected}
        aria-label={`Select verse ${verse.number}`}
        onClick={(event) => {
          event.stopPropagation();
          onSelectVerse(verse.number);
        }}
        className="mr-1 inline-block align-super font-sans text-[0.64rem] leading-none font-bold text-gold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {verse.number}
      </button>
      <span className="whitespace-pre-wrap">
        {verse.segments.map((segment, segmentIndex) => (
          <Segment
            key={`${verse.number}-${segmentIndex}`}
            segment={segment}
            verseNumber={verse.number}
            noteTypes={noteTypes}
            interlinearMode={interlinearMode}
            onOpenVerse={onOpenVerse}
            onOpenWord={onOpenWord}
          />
        ))}
      </span>
      {markers?.notes && <Marker label="*" title="Footnotes for this verse" verse={verse.number} onOpenVerse={onOpenVerse} />}
      {markers?.references && <Marker label="†" title="Cross-references for this verse" verse={verse.number} onOpenVerse={onOpenVerse} />}
      {" "}
    </span>
  );
}

function Segment({
  segment,
  verseNumber,
  noteTypes,
  interlinearMode,
  onOpenVerse,
  onOpenWord,
}: {
  readonly segment: BibleSegment;
  readonly verseNumber: number;
  readonly noteTypes: ReadonlyMap<string, string>;
  readonly interlinearMode: InterlinearMode;
  readonly onOpenVerse: (verse: number) => void;
  readonly onOpenWord: (verse: number, word: BibleWord) => void;
}) {
  if (segment.marker) {
    const mapped = noteTypes.get(`${verseNumber}:${segment.text}`);
    // Numeric callers without a matching footnote are the NET promo notes that
    // were dropped at import; they must not leave stray numbers in the text.
    const label = mapped ?? (/^\d+$/.test(segment.text) ? null : segment.text);
    if (label === null) return null;
    return (
      <button
        type="button"
        aria-label={`Open note ${label} for verse ${verseNumber}`}
        onClick={(event) => {
          event.stopPropagation();
          onOpenVerse(verseNumber);
        }}
        className="mx-0.5 align-super font-sans text-[0.62rem] leading-none font-bold text-gold underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {label}
      </button>
    );
  }

  if (segment.word) {
    const word = segment.word;
    const language = wordLanguage(word);
    if (interlinearMode === "inline") {
      return (
        <span>
          {segment.text}
          <span className="mx-1 inline-flex flex-wrap items-baseline gap-x-1 align-baseline font-sans text-[0.66rem] leading-snug text-muted-foreground">
            {word.original && (
              <span className="font-bible text-[0.82rem] text-[#6d4c2f]" lang={languageTag(language)}>
                {word.original}
              </span>
            )}
            {word.transliteration && <span className="italic">{word.transliteration}</span>}
            {word.strongs.map((code) => <StrongsBadge key={code} code={code} />)}
            {word.morphology && (/^[HG]\d+$/.test(word.morphology)
              ? <StrongsBadge code={word.morphology} />
              : <span>{word.morphology}</span>)}
          </span>
        </span>
      );
    }
    // Keep surrounding whitespace outside the button so the underline covers
    // only the word or phrase that actually has interlinear data.
    const [, leading = "", core = segment.text, trailing = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(segment.text) ?? [];
    return (
      <>
        {leading}
        <button
          type="button"
          aria-label={`Interlinear details for ${word.text}`}
          onClick={(event) => {
            event.stopPropagation();
            onOpenWord(verseNumber, word);
          }}
          className="rounded-sm underline decoration-gold decoration-dotted underline-offset-4 outline-none hover:bg-gold/10 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {core}
        </button>
        {trailing}
      </>
    );
  }

  return (
    <span className={cn(segment.red && "text-[#a3473b]", segment.bold && "font-semibold", segment.italic && "italic")}>
      {segment.text}
    </span>
  );
}

function Marker({
  label,
  title,
  verse,
  onOpenVerse,
}: {
  readonly label: string;
  readonly title: string;
  readonly verse: number;
  readonly onOpenVerse: (verse: number) => void;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={`${title} (verse ${verse})`}
      onClick={(event) => {
        event.stopPropagation();
        onOpenVerse(verse);
      }}
      className="mx-0.5 align-super font-sans text-[0.62rem] leading-none font-bold text-gold outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {label}
    </button>
  );
}
