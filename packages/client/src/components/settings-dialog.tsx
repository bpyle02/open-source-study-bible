import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { BibleLayout, InterlinearMode } from "./passage-reader.js";

export function SettingsDialog({
  open,
  onOpenChange,
  interlinearMode,
  onInterlinearModeChange,
  bibleLayout,
  onBibleLayoutChange,
  onManageModules,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly interlinearMode: InterlinearMode;
  readonly onInterlinearModeChange: (mode: InterlinearMode) => void;
  readonly bibleLayout: BibleLayout;
  readonly onBibleLayoutChange: (layout: BibleLayout) => void;
  readonly onManageModules: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-serif text-lg">Settings</DialogTitle>
          <DialogDescription>Reading options are saved on this device.</DialogDescription>
        </DialogHeader>

        <section className="grid gap-2" aria-labelledby="interlinear-setting">
          <h3 id="interlinear-setting" className="text-sm font-semibold text-green-strong">
            Interlinear display
          </h3>
          <div role="radiogroup" aria-label="Interlinear display" className="grid gap-2">
            <ModeOption
              selected={interlinearMode === "tap"}
              onSelect={() => onInterlinearModeChange("tap")}
              title="Show on tap or click"
              description="Words with original-language data are underlined. Tap a word to see its Hebrew or Greek text, transliteration, Strong's number, and morphology."
            />
            <ModeOption
              selected={interlinearMode === "inline"}
              onSelect={() => onInterlinearModeChange("inline")}
              title="Show everything inline"
              description="Original text, transliteration, Strong's numbers, and morphology appear next to every English word."
            />
          </div>
        </section>

        <section className="grid gap-2" aria-labelledby="layout-setting">
          <h3 id="layout-setting" className="text-sm font-semibold text-green-strong">
            Bible layout
          </h3>
          <div role="radiogroup" aria-label="Bible layout" className="grid gap-2">
            <ModeOption
              selected={bibleLayout === "paragraph"}
              onSelect={() => onBibleLayoutChange("paragraph")}
              title="Paragraph layout"
              description="Verses flow together in paragraphs, following the source text."
            />
            <ModeOption
              selected={bibleLayout === "verse"}
              onSelect={() => onBibleLayoutChange("verse")}
              title="Verse by verse"
              description="Each verse starts on its own line."
            />
          </div>
        </section>

        <section className="grid gap-2" aria-labelledby="library-setting">
          <h3 id="library-setting" className="text-sm font-semibold text-green-strong">
            Library
          </h3>
          <Button variant="outline" className="justify-start" onClick={onManageModules}>
            Manage modules
          </Button>
          <p className="text-xs leading-relaxed text-muted-foreground">
            See which e-Sword modules are active, why others are inactive, and inspect their database schema.
          </p>
        </section>
      </DialogContent>
    </Dialog>
  );
}

function ModeOption({
  selected,
  onSelect,
  title,
  description,
}: {
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly title: string;
  readonly description: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        selected ? "border-primary bg-secondary" : "border-input bg-card hover:bg-muted",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border",
          selected ? "border-primary bg-primary text-primary-foreground" : "border-input",
        )}
      >
        {selected && <Check className="size-3" />}
      </span>
      <span className="grid gap-0.5">
        <span className="text-sm font-semibold text-green-strong">{title}</span>
        <span className="text-xs leading-relaxed text-muted-foreground">{description}</span>
      </span>
    </button>
  );
}
