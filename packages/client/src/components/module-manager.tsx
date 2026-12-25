import { Fragment, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, CheckCircle2, CircleSlash, Database, FileText, KeyRound } from "lucide-react";
import { apiGet, type EswordModuleDetail, type EswordModuleListResponse, type EswordModuleSummary } from "../api.js";
import { Markdown } from "./markdown.js";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function ModuleManager({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [library, setLibrary] = useState<EswordModuleListResponse | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<EswordModuleDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setListError(null);
    apiGet<EswordModuleListResponse>("/api/v1/modules", controller.signal)
      .then(setLibrary)
      .catch((error: unknown) => {
        if (!isAbort(error)) setListError(messageOf(error));
      });
    return () => controller.abort();
  }, [open]);

  useEffect(() => {
    if (!open || selected === null) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    setLoadingDetail(true);
    setDetailError(null);
    setDetail(null);
    apiGet<EswordModuleDetail>(`/api/v1/modules/${encodeURIComponent(selected)}`, controller.signal)
      .then(setDetail)
      .catch((error: unknown) => {
        if (!isAbort(error)) setDetailError(messageOf(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDetail(false);
      });
    return () => controller.abort();
  }, [open, selected]);

  const active = library?.modules.filter((module) => module.status === "active") ?? [];
  const inactive = library?.modules.filter((module) => module.status === "inactive") ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setSelected(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="flex h-[90dvh] max-h-[90dvh] flex-col gap-4 overflow-hidden sm:max-w-5xl">
        <DialogHeader className="shrink-0">
          <DialogTitle className="font-serif text-lg">Module management</DialogTitle>
          <DialogDescription>
            e-Sword modules in the <code className="rounded bg-muted px-1">esword/</code> folder and whether the active
            library uses them.
          </DialogDescription>
        </DialogHeader>

        {listError && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{listError}</AlertDescription>
          </Alert>
        )}

        <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <div className="flex min-h-0 flex-col gap-3 overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {library && (
                <>
                  <Badge variant="secondary">{active.length} active</Badge>
                  <Badge variant="outline">{inactive.length} inactive</Badge>
                  <span>{library.distribution === "local" ? "Local library" : library.distribution === "public" ? "Public library" : "No library"}</span>
                </>
              )}
            </div>
            <div className="min-h-0 overflow-y-auto pr-1" aria-label="Modules">
              {!library && !listError && (
                <div className="grid gap-2">
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              )}
              {library && !library.directoryExists && (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  The esword/ folder was not found on the server.
                </p>
              )}
              {library?.directoryExists && library.modules.length === 0 && (
                <p className="py-6 text-center text-sm text-muted-foreground">No module files in esword/.</p>
              )}
              {active.length > 0 && (
                <ModuleGroup title="Active" modules={active} selected={selected} onSelect={setSelected} />
              )}
              {inactive.length > 0 && (
                <ModuleGroup title="Inactive" modules={inactive} selected={selected} onSelect={setSelected} />
              )}
            </div>
          </div>

          <div className="min-h-0 overflow-y-auto rounded-xl border bg-card p-4 pr-2" aria-label="Module details">
            <div className="pr-2">
              {selected === null && (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  Select a module to see its metadata, tables, and database schema.
                </p>
              )}
              {selected !== null && loadingDetail && (
                <div className="grid gap-2">
                  <Skeleton className="h-8 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-5/6" />
                </div>
              )}
              {detailError && (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{detailError}</AlertDescription>
                </Alert>
              )}
              {detail && (
                <>
                  <Button variant="ghost" size="sm" className="-ml-2 mb-2 md:hidden" onClick={() => setSelected(null)}>
                    <ArrowLeft aria-hidden="true" />
                    Back to modules
                  </Button>
                  <ModuleDetails detail={detail} />
                </>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ModuleGroup({
  title,
  modules,
  selected,
  onSelect,
}: {
  readonly title: string;
  readonly modules: readonly EswordModuleSummary[];
  readonly selected: string | null;
  readonly onSelect: (fileName: string) => void;
}) {
  return (
    <section aria-label={`${title} modules`} className="mb-4">
      <h3 className="mb-1.5 text-[0.68rem] font-bold tracking-[0.08em] text-muted-foreground uppercase">{title}</h3>
      <ul className="grid gap-1.5">
        {modules.map((module) => (
          <li key={module.fileName}>
            <button
              type="button"
              aria-pressed={selected === module.fileName}
              onClick={() => onSelect(module.fileName)}
              className={cn(
                "w-full rounded-lg border p-2.5 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                selected === module.fileName
                  ? "border-primary bg-secondary"
                  : "border-input bg-card hover:bg-muted",
              )}
            >
              <span className="flex items-start gap-2">
                {module.status === "active"
                  ? <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-green-strong" />
                  : module.encrypted
                    ? <KeyRound aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    : <CircleSlash aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                <span className="grid min-w-0 gap-0.5">
                  <span className="truncate text-sm font-medium text-green-strong">{module.title}</span>
                  <span className="truncate font-mono text-[0.68rem] text-muted-foreground">{module.fileName}</span>
                  {module.status === "inactive" && module.inactiveReason && (
                    <span className="line-clamp-2 text-[0.68rem] leading-snug text-muted-foreground">
                      {module.inactiveReason}
                    </span>
                  )}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ModuleDetails({ detail }: { readonly detail: EswordModuleDetail }) {
  const metadata = Object.entries(detail.details).filter(([key]) => key.toLowerCase() !== "information");
  return (
    <div className="grid gap-4">
      <header className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-serif text-lg font-medium text-green-strong">{detail.title}</h3>
          <Badge variant={detail.status === "active" ? "secondary" : "outline"}>
            {detail.status === "active" ? "Active" : "Inactive"}
          </Badge>
          {detail.encrypted && <Badge variant="destructive">Encrypted</Badge>}
        </div>
        <p className="font-mono text-xs text-muted-foreground">
          {detail.fileName} · {detail.formatLabel} · {formatBytes(detail.sizeBytes)}
        </p>
        {detail.status === "inactive" && detail.inactiveReason && (
          <Alert className="mt-1">
            <AlertDescription>{detail.inactiveReason}</AlertDescription>
          </Alert>
        )}
      </header>

      {detail.activeSource && (
        <Section title="Active library source">
          <dl className="grid gap-1 text-xs sm:grid-cols-[9rem_minmax(0,1fr)]">
            <dt className="text-muted-foreground">Source ID</dt>
            <dd>{detail.activeSource.id}</dd>
            <dt className="text-muted-foreground">Kind</dt>
            <dd>{detail.activeSource.kind}</dd>
            <dt className="text-muted-foreground">Title</dt>
            <dd>{detail.activeSource.title}</dd>
            {detail.activeSource.author && (<><dt className="text-muted-foreground">Author</dt><dd>{detail.activeSource.author}</dd></>)}
            <dt className="text-muted-foreground">License</dt>
            <dd>{detail.activeSource.licenseStatus} · {detail.activeSource.releaseScope}</dd>
            <dt className="text-muted-foreground">Provenance</dt>
            <dd>{detail.activeSource.provenance}</dd>
            {detail.activeSource.attribution && (<><dt className="text-muted-foreground">Attribution</dt><dd>{detail.activeSource.attribution}</dd></>)}
          </dl>
          {detail.importedCounts && Object.keys(detail.importedCounts).length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {Object.entries(detail.importedCounts).map(([label, count]) => (
                <Badge key={label} variant="secondary">{formatCount(label)}: {count.toLocaleString()}</Badge>
              ))}
            </div>
          )}
        </Section>
      )}

      {metadata.length > 0 && (
        <Section title="Module metadata">
          <dl className="grid gap-1 text-xs sm:grid-cols-[9rem_minmax(0,1fr)]">
            {metadata.map(([key, value]) => (
              <Fragment key={key}>
                <dt className="text-muted-foreground">{key}</dt>
                <dd className="break-words">{value === null ? "—" : String(value)}</dd>
              </Fragment>
            ))}
          </dl>
        </Section>
      )}

      {detail.informationMarkdown && (
        <Section title="About this module">
          <div className="markdown-body max-h-56 overflow-y-auto rounded-lg border bg-muted/20 p-2.5">
            <Markdown>{detail.informationMarkdown}</Markdown>
          </div>
        </Section>
      )}

      {detail.sqliteInfo && (
        <Section title="SQLite database">
          <dl className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-4">
            <Info label="Page size" value={detail.sqliteInfo.pageSize.toLocaleString()} />
            <Info label="Pages" value={detail.sqliteInfo.pageCount.toLocaleString()} />
            <Info label="Encoding" value={detail.sqliteInfo.encoding} />
            <Info label="User version" value={String(detail.sqliteInfo.userVersion)} />
          </dl>
        </Section>
      )}

      {detail.tables.length > 0 && (
        <Section title={`Tables (${detail.tables.length})`}>
          <div className="grid gap-2">
            {detail.tables.map((table) => (
              <details key={table.name} className="rounded-lg border bg-card px-2.5 py-2">
                <summary className="cursor-pointer text-sm font-medium text-green-strong">
                  {table.name}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {table.rowCount.toLocaleString()} rows · {table.columns.length} columns
                  </span>
                </summary>
                <div className="mt-2 grid gap-2 text-xs">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr className="border-b">
                          <th className="py-1 pr-3 font-semibold">Column</th>
                          <th className="py-1 pr-3 font-semibold">Type</th>
                          <th className="py-1 pr-3 font-semibold">Stored as</th>
                          <th className="py-1 font-semibold">Flags</th>
                        </tr>
                      </thead>
                      <tbody>
                        {table.columns.map((column) => (
                          <tr key={column.name} className="border-b border-border/50">
                            <td className="py-1 pr-3 font-mono">{column.name}</td>
                            <td className="py-1 pr-3">{column.declaredType}</td>
                            <td className="py-1 pr-3">{column.storageKind ?? "—"}</td>
                            <td className="py-1">
                              {[column.primaryKey ? "PK" : "", column.notNull ? "NOT NULL" : ""].filter(Boolean).join(", ") || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {table.indexes.length > 0 && (
                    <p className="text-muted-foreground">
                      Indexes: {table.indexes.map((index) => `${index.name}${index.unique ? " (unique)" : ""}`).join(", ")}
                    </p>
                  )}
                  {table.sampleRows.length > 0 && (
                    <details>
                      <summary className="cursor-pointer text-muted-foreground">Sample rows</summary>
                      <div className="mt-1 grid gap-1">
                        {table.sampleRows.map((row, index) => (
                          <pre key={index} className="overflow-x-auto rounded bg-muted p-2 text-[0.68rem] leading-relaxed">
                            {JSON.stringify(row, null, 2)}
                          </pre>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              </details>
            ))}
          </div>
        </Section>
      )}

      {detail.schemaSql && (
        <Section title="Database schema (DDL)">
          <pre className="max-h-72 overflow-auto rounded-lg bg-muted p-2.5 text-[0.68rem] leading-relaxed">
            {detail.schemaSql}
          </pre>
        </Section>
      )}

      {!detail.sqliteAvailable && (
        <p className="text-sm text-muted-foreground">No database schema is available for this file.</p>
      )}
    </div>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="grid gap-1.5">
      <h4 className="text-xs font-bold tracking-[0.08em] text-muted-foreground uppercase">{title}</h4>
      {children}
    </section>
  );
}

function Info({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="rounded-md border bg-muted/20 px-2 py-1">
      <dt className="text-[0.62rem] text-muted-foreground uppercase">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatCount(label: string): string {
  return label.replace(/([A-Z])/g, " $1").replace(/^./, (character) => character.toUpperCase()).trim();
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "An unexpected error occurred.";
}
