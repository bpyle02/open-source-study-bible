import { open, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  decodeEntities,
  ESWORD_BIBLE_EXTENSIONS,
  ESWORD_COMMENTARY_EXTENSIONS,
  ESWORD_CROSS_REFERENCE_EXTENSIONS,
  ESWORD_HEADINGS_EXTENSIONS,
  ESWORD_LEXICON_EXTENSIONS,
  eswordModuleId,
  isReleaseAllowedSource,
  markupToMarkdown,
} from "@ossb/content-pipeline";
import type { PostgresQueryClient } from "@ossb/search";

const SQLITE_MAGIC = "SQLite format 3\0";

const KNOWN_TEXT_COLUMNS = [
  "Scripture",
  "Comments",
  "Definition",
  "Content",
  "Devotion",
  "Data",
  "Notes",
  "Title",
] as const;

export type ModuleKind =
  | "bible"
  | "commentary"
  | "lexicon"
  | "headings"
  | "cross-reference"
  | "dictionary"
  | "devotional"
  | "unknown";

export type InactiveCategory =
  | "encrypted"
  | "superseded"
  | "unsupported"
  | "release-gated"
  | "not-imported"
  | "invalid";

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
  readonly kind: ModuleKind;
  readonly formatLabel: string;
  readonly sizeBytes: number;
  readonly title: string;
  readonly abbreviation: string | null;
  readonly sqliteAvailable: boolean;
  readonly encrypted: boolean;
  readonly supported: boolean;
  readonly status: "active" | "inactive";
  readonly inactiveCategory: InactiveCategory | null;
  readonly inactiveReason: string | null;
  readonly supersededBy: string | null;
  readonly activeSource: ActiveSourceSummary | null;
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

export interface EswordModuleListResponse {
  readonly directoryExists: boolean;
  readonly activeBundleId: string | null;
  readonly distribution: "public" | "local" | null;
  readonly modules: readonly EswordModuleSummary[];
}

interface ActiveLibraryContext {
  readonly activeBundleId: string | null;
  readonly distribution: "public" | "local" | null;
  readonly sourcesById: ReadonlyMap<string, ActiveSourceSummary>;
}

export function isSafeModuleFileName(fileName: string): boolean {
  if (!fileName || fileName.length > 255) return false;
  if (fileName.includes("/") || fileName.includes("\\") || fileName.includes("\0") || fileName.includes("..")) {
    return false;
  }
  if (path.basename(fileName) !== fileName) return false;
  if (fileName.startsWith(".")) return false;
  if (fileName.toLowerCase() === "readme.md") return false;
  return true;
}

export async function listEswordModules(
  eswordDirectory: string,
  database: PostgresQueryClient,
  servedSourceScopeSql: string,
): Promise<EswordModuleListResponse> {
  const context = await loadActiveLibraryContext(database, servedSourceScopeSql);
  let entries;
  try {
    entries = await readdir(eswordDirectory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return {
        directoryExists: false,
        activeBundleId: context.activeBundleId,
        distribution: context.distribution,
        modules: [],
      };
    }
    throw error;
  }

  const fileNames = entries
    .filter((entry) => entry.isFile() && isSafeModuleFileName(entry.name))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }));

  const htmlReplacements = buildHtmlReplacementMap(fileNames);
  const modules: EswordModuleSummary[] = [];
  for (const fileName of fileNames) {
    const filePath = path.join(eswordDirectory, fileName);
    const fileStat = await stat(filePath);
    const probe = await probeModuleFile(filePath);
    modules.push(buildModuleSummary({
      fileName,
      sizeBytes: fileStat.size,
      probe,
      supersededBy: htmlReplacements.get(fileName) ?? null,
      context,
    }));
  }

  return {
    directoryExists: true,
    activeBundleId: context.activeBundleId,
    distribution: context.distribution,
    modules,
  };
}

export async function inspectEswordModule(
  eswordDirectory: string,
  fileName: string,
  database: PostgresQueryClient,
  servedSourceScopeSql: string,
): Promise<EswordModuleDetail | null> {
  if (!isSafeModuleFileName(fileName)) {
    throw new InvalidModuleNameError(`Invalid module file name: ${fileName}`);
  }

  let entries;
  try {
    entries = await readdir(eswordDirectory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }

  const allFiles = entries
    .filter((entry) => entry.isFile() && isSafeModuleFileName(entry.name))
    .map((entry) => entry.name);
  const matchedName = allFiles.find((candidate) => candidate === fileName);
  if (!matchedName) return null;

  const root = path.resolve(eswordDirectory);
  const filePath = path.resolve(root, matchedName);
  if (path.dirname(filePath) !== root) {
    throw new InvalidModuleNameError(`Invalid module file name: ${fileName}`);
  }

  const [fileStat, context, probe] = await Promise.all([
    stat(filePath),
    loadActiveLibraryContext(database, servedSourceScopeSql),
    probeModuleFile(filePath),
  ]);
  const htmlReplacements = buildHtmlReplacementMap(allFiles);
  const summary = buildModuleSummary({
    fileName: matchedName,
    sizeBytes: fileStat.size,
    probe,
    supersededBy: htmlReplacements.get(matchedName) ?? null,
    context,
  });

  const importedCounts = summary.activeSource
    ? await loadImportedCounts(database, summary.sourceId)
    : null;

  if (!probe.sqliteAvailable) {
    return {
      ...summary,
      sqliteInfo: null,
      details: {},
      informationMarkdown: null,
      importedCounts,
      tables: [],
      schemaSql: null,
    };
  }

  const sqlite = new DatabaseSync(filePath, { readOnly: true });
  try {
    const sqliteInfo = {
      pageSize: pragmaNumber(sqlite, "page_size"),
      pageCount: pragmaNumber(sqlite, "page_count"),
      encoding: pragmaText(sqlite, "encoding") || "UTF-8",
      userVersion: pragmaNumber(sqlite, "user_version"),
      applicationId: pragmaNumber(sqlite, "application_id"),
    };

    const { details, informationMarkdown } = readDetailedMetadata(sqlite);
    const masterRows = sqlite.prepare(
      `SELECT type, name, tbl_name AS tableName, sql
       FROM sqlite_master
       WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_autoindex_%'
       ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`,
    ).all() as unknown as readonly {
      type: "table" | "index";
      name: string;
      tableName: string;
      sql: string | null;
    }[];

    const indexMap = new Map<string, SqliteIndexSchema[]>();
    for (const row of masterRows) {
      if (row.type !== "index") continue;
      const list = indexMap.get(row.tableName) ?? [];
      const indexList = sqlite.prepare(`PRAGMA index_list(${quoteIdent(row.tableName)})`).all() as unknown as readonly {
        name: string;
        unique: number;
      }[];
      const unique = indexList.find((item) => item.name === row.name)?.unique === 1;
      list.push({ name: row.name, unique, sql: row.sql });
      indexMap.set(row.tableName, list);
    }

    const tables: SqliteTableSchema[] = [];
    for (const row of masterRows) {
      if (row.type !== "table") continue;
      const tableQuoted = quoteIdent(row.name);
      const countRow = sqlite.prepare(`SELECT COUNT(*) AS count FROM ${tableQuoted}`).get() as { count: number };
      const rawColumns = sqlite.prepare(`PRAGMA table_info(${tableQuoted})`).all() as unknown as readonly {
        cid: number;
        name: string;
        type: string;
        notnull: number;
        dflt_value: string | null;
        pk: number;
      }[];

      const columns: SqliteColumnSchema[] = rawColumns.map((column) => {
        const colQuoted = quoteIdent(column.name);
        const kindRow = sqlite.prepare(
          `SELECT typeof(${colQuoted}) AS kind FROM ${tableQuoted} WHERE ${colQuoted} IS NOT NULL LIMIT 1`,
        ).get() as { kind: string } | undefined;
        return {
          cid: column.cid,
          name: column.name,
          declaredType: column.type || "ANY",
          storageKind: kindRow?.kind ?? null,
          notNull: column.notnull === 1,
          defaultValue: column.dflt_value,
          primaryKey: column.pk > 0,
        };
      });

      const rawSamples = sqlite.prepare(`SELECT * FROM ${tableQuoted} LIMIT 3`).all() as Record<string, unknown>[];
      const sampleRows = rawSamples.map((sample) => formatSampleRow(sample));

      tables.push({
        name: row.name,
        rowCount: Number(countRow.count ?? 0),
        sql: row.sql,
        columns,
        indexes: indexMap.get(row.name) ?? [],
        sampleRows,
      });
    }

    const ddlStatements = masterRows
      .map((entry) => entry.sql?.trim())
      .filter((sql): sql is string => Boolean(sql))
      .map((sql) => (sql.endsWith(";") ? sql : `${sql};`));

    return {
      ...summary,
      sqliteInfo,
      details,
      informationMarkdown,
      importedCounts,
      tables,
      schemaSql: ddlStatements.length > 0 ? ddlStatements.join("\n\n") : null,
    };
  } finally {
    sqlite.close();
  }
}

export class InvalidModuleNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidModuleNameError";
  }
}

interface ModuleProbe {
  readonly sqliteAvailable: boolean;
  readonly sqliteError: string | null;
  readonly encrypted: boolean;
  readonly hasLicenseTable: boolean;
  readonly blobColumns: readonly string[];
  readonly title: string | null;
  readonly abbreviation: string | null;
}

async function isSqliteHeader(filePath: string): Promise<boolean> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(16);
    const { bytesRead } = await handle.read(buffer, 0, 16, 0);
    if (bytesRead < 16) return false;
    return buffer.toString("latin1") === SQLITE_MAGIC;
  } finally {
    await handle.close();
  }
}

async function probeModuleFile(filePath: string): Promise<ModuleProbe> {
  if (!(await isSqliteHeader(filePath))) {
    return {
      sqliteAvailable: false,
      sqliteError: "File header is not SQLite format 3.",
      encrypted: false,
      hasLicenseTable: false,
      blobColumns: [],
      title: null,
      abbreviation: null,
    };
  }

  let sqlite: DatabaseSync | null = null;
  try {
    sqlite = new DatabaseSync(filePath, { readOnly: true });
    const tableNames = (sqlite.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).all() as unknown as readonly { name: string }[]).map((row) => row.name);
    const tableSet = new Set(tableNames);

    let hasLicenseTable = false;
    if (tableSet.has("sqliteplus_license")) {
      hasLicenseTable = sqlite.prepare("SELECT 1 AS found FROM sqliteplus_license LIMIT 1").get() !== undefined;
    }

    const blobColumns: string[] = [];
    for (const table of tableNames) {
      if (table === "sqliteplus_license" || table.startsWith("sqlite_")) continue;
      const columns = (sqlite.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as unknown as readonly {
        name: string;
      }[]).map((col) => col.name);
      for (const column of KNOWN_TEXT_COLUMNS) {
        if (!columns.includes(column)) continue;
        const kindRow = sqlite.prepare(
          `SELECT typeof(${quoteIdent(column)}) AS kind FROM ${quoteIdent(table)} WHERE ${quoteIdent(column)} IS NOT NULL LIMIT 1`,
        ).get() as { kind: string } | undefined;
        if (kindRow?.kind === "blob") blobColumns.push(`${table}.${column}`);
      }
    }

    let title: string | null = null;
    let abbreviation: string | null = null;
    if (tableSet.has("Details")) {
      const details = (sqlite.prepare("SELECT * FROM Details LIMIT 1").get() as Record<string, unknown> | undefined) ?? {};
      title = pickDetailString(details, ["Title", "Description"]);
      abbreviation = pickDetailString(details, ["Abbreviation"]);
    }

    return {
      sqliteAvailable: true,
      sqliteError: null,
      encrypted: hasLicenseTable || blobColumns.length > 0,
      hasLicenseTable,
      blobColumns,
      title,
      abbreviation,
    };
  } catch (error) {
    return {
      sqliteAvailable: false,
      sqliteError: error instanceof Error ? error.message : String(error),
      encrypted: false,
      hasLicenseTable: false,
      blobColumns: [],
      title: null,
      abbreviation: null,
    };
  } finally {
    sqlite?.close();
  }
}

function classifyExtension(fileName: string): {
  readonly kind: ModuleKind;
  readonly formatLabel: string;
  readonly supported: boolean;
} {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".bbli") return { kind: "bible", formatLabel: "Bible (HTML, e-Sword 11+)", supported: true };
  if (ext === ".bblx") return { kind: "bible", formatLabel: "Bible (RTF, e-Sword 9–10)", supported: true };
  if (ext === ".cmti") return { kind: "commentary", formatLabel: "Commentary (HTML, e-Sword 11+)", supported: true };
  if (ext === ".cmtx") return { kind: "commentary", formatLabel: "Commentary / Notes (RTF, e-Sword 9–10)", supported: true };
  if (ext === ".lexi") return { kind: "lexicon", formatLabel: "Lexicon / Dictionary (HTML, e-Sword 11+)", supported: true };
  if (ext === ".lexx") return { kind: "lexicon", formatLabel: "Lexicon / Dictionary (RTF, e-Sword 9–10)", supported: true };
  if (ESWORD_HEADINGS_EXTENSIONS.includes(ext) && /^headings\b/i.test(fileName)) {
    return { kind: "headings", formatLabel: "Shared Section Headings", supported: true };
  }
  if (ESWORD_CROSS_REFERENCE_EXTENSIONS.includes(ext)) {
    return {
      kind: "cross-reference",
      formatLabel: ext === ".refi" ? "Reference Book (HTML)" : "Reference Book (RTF)",
      supported: false,
    };
  }
  if (ext === ".dcti" || ext === ".dctx") {
    return {
      kind: "dictionary",
      formatLabel: ext === ".dcti" ? "Topical Dictionary (HTML)" : "Topical Dictionary (RTF)",
      supported: false,
    };
  }
  if (ext === ".devi" || ext === ".devx") {
    return {
      kind: "devotional",
      formatLabel: ext === ".devi" ? "Daily Devotional (HTML)" : "Daily Devotional (RTF)",
      supported: false,
    };
  }
  return {
    kind: "unknown",
    formatLabel: ext ? `Unrecognized file (${ext})` : "Unrecognized file",
    supported:
      ESWORD_BIBLE_EXTENSIONS.includes(ext) ||
      ESWORD_COMMENTARY_EXTENSIONS.includes(ext) ||
      ESWORD_LEXICON_EXTENSIONS.includes(ext),
  };
}

function buildHtmlReplacementMap(fileNames: readonly string[]): Map<string, string> {
  const familyKey = (name: string) => path.basename(name, path.extname(name)).toLowerCase().replace(/[^a-z0-9]/g, "");
  const htmlByFamily = new Map<string, string>();
  for (const name of fileNames) {
    const ext = path.extname(name).toLowerCase();
    if (ext === ".bbli" || ext === ".cmti") {
      htmlByFamily.set(`${ext}:${familyKey(name)}`, name);
    }
  }
  const superseded = new Map<string, string>();
  for (const name of fileNames) {
    const ext = path.extname(name).toLowerCase();
    if (ext !== ".bblx" && ext !== ".cmtx") continue;
    const htmlExt = ext === ".bblx" ? ".bbli" : ".cmti";
    const match = htmlByFamily.get(`${htmlExt}:${familyKey(name)}`);
    if (match) superseded.set(name, match);
  }
  return superseded;
}

function buildModuleSummary({
  fileName,
  sizeBytes,
  probe,
  supersededBy,
  context,
}: {
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly probe: ModuleProbe;
  readonly supersededBy: string | null;
  readonly context: ActiveLibraryContext;
}): EswordModuleSummary {
  const extension = path.extname(fileName).toLowerCase();
  const sourceId = eswordModuleId(fileName);
  const { kind, formatLabel, supported } = classifyExtension(fileName);
  const activeSource = supersededBy === null ? (context.sourcesById.get(sourceId) ?? null) : null;
  const title = probe.title
    ?? activeSource?.title
    ?? (kind === "headings" ? "e-Sword Shared Section Headings" : path.basename(fileName, extension));

  if (activeSource) {
    return {
      fileName,
      sourceId,
      extension,
      kind,
      formatLabel,
      sizeBytes,
      title,
      abbreviation: probe.abbreviation,
      sqliteAvailable: probe.sqliteAvailable,
      encrypted: probe.encrypted,
      supported,
      status: "active",
      inactiveCategory: null,
      inactiveReason: null,
      supersededBy: null,
      activeSource,
    };
  }

  const inactive = explainInactive({
    extension,
    sourceId,
    formatLabel,
    supported,
    probe,
    supersededBy,
    distribution: context.distribution,
    hasActiveBundle: context.activeBundleId !== null,
  });

  return {
    fileName,
    sourceId,
    extension,
    kind,
    formatLabel,
    sizeBytes,
    title,
    abbreviation: probe.abbreviation,
    sqliteAvailable: probe.sqliteAvailable,
    encrypted: probe.encrypted,
    supported,
    status: "inactive",
    inactiveCategory: inactive.category,
    inactiveReason: inactive.reason,
    supersededBy,
    activeSource: null,
  };
}

function explainInactive({
  extension,
  sourceId,
  formatLabel,
  supported,
  probe,
  supersededBy,
  distribution,
  hasActiveBundle,
}: {
  readonly extension: string;
  readonly sourceId: string;
  readonly formatLabel: string;
  readonly supported: boolean;
  readonly probe: ModuleProbe;
  readonly supersededBy: string | null;
  readonly distribution: "public" | "local" | null;
  readonly hasActiveBundle: boolean;
}): { readonly category: InactiveCategory; readonly reason: string } {
  if (!probe.sqliteAvailable) {
    return {
      category: "invalid",
      reason: `Not a readable SQLite e-Sword module (${probe.sqliteError ?? "unrecognized format"}).`,
    };
  }

  if (supersededBy) {
    const htmlExt = path.extname(supersededBy).toLowerCase();
    return {
      category: "superseded",
      reason: `Skipped because ${supersededBy} is present; the HTML (${htmlExt}) module is preferred over the duplicate RTF (${extension}) variant.`,
    };
  }

  if (probe.encrypted && !supported) {
    return {
      category: "encrypted",
      reason: `Product-key encrypted (sqliteplus_license with encrypted BLOB content), and ${formatLabel} modules do not have an importer yet.`,
    };
  }

  if (probe.encrypted) {
    const columns = probe.blobColumns.length > 0 ? ` (${probe.blobColumns.join(", ")})` : "";
    return {
      category: "encrypted",
      reason: `Product-key encrypted / premium e-Sword module${columns}. Replace with an unlocked copy from the publisher to import it.`,
    };
  }

  if (!supported) {
    return {
      category: "unsupported",
      reason: `No importer is connected yet for ${formatLabel} (${extension || "unknown"}) files.`,
    };
  }

  if (!hasActiveBundle) {
    return {
      category: "not-imported",
      reason: "No library bundle is currently imported into PostgreSQL. Build, activate, and import a bundle to enable readable modules.",
    };
  }

  if (distribution === "public" && !isReleaseAllowedSource(sourceId)) {
    return {
      category: "release-gated",
      reason: "Active bundle is public-only and this module is not on the public release allowlist. Build and import a local bundle to use it locally.",
    };
  }

  return {
    category: "not-imported",
    reason: "Readable module is not in the currently imported bundle yet. Rebuild and reimport the bundle to activate it.",
  };
}

async function loadActiveLibraryContext(
  database: PostgresQueryClient,
  servedSourceScopeSql: string,
): Promise<ActiveLibraryContext> {
  try {
    const release = await database.query<{
      bundle_id: string;
      distribution: "public" | "local";
    }>(
      `SELECT r.bundle_id, COALESCE(r.distribution, 'public') AS distribution
       FROM active_library AS active
       JOIN library_release AS r ON r.bundle_id = active.bundle_id
       WHERE active.singleton = TRUE`,
    );
    const active = release.rows[0];
    if (!active) {
      return { activeBundleId: null, distribution: null, sourcesById: new Map() };
    }
    const sources = await database.query<{
      id: string;
      kind: string;
      title: string;
      author: string | null;
      license_status: string;
      release_scope: string;
      provenance: string;
      attribution: string | null;
    }>(
      `SELECT s.id, s.kind, s.title, s.author, s.license_status, s.release_scope, s.provenance, s.attribution
       FROM library_source AS s
       WHERE ${servedSourceScopeSql}`,
    );
    return {
      activeBundleId: active.bundle_id,
      distribution: active.distribution === "local" ? "local" : "public",
      sourcesById: new Map(
        sources.rows.map((row) => [
          row.id,
          {
            id: row.id,
            kind: row.kind,
            title: row.title,
            author: row.author,
            licenseStatus: row.license_status,
            releaseScope: row.release_scope,
            provenance: row.provenance,
            attribution: row.attribution,
          },
        ]),
      ),
    };
  } catch {
    return { activeBundleId: null, distribution: null, sourcesById: new Map() };
  }
}

async function loadImportedCounts(
  database: PostgresQueryClient,
  sourceId: string,
): Promise<Readonly<Record<string, number>>> {
  const counts: Record<string, number> = {};
  const queries: readonly [string, string][] = [
    ["bibleChapters", "SELECT COUNT(*)::int AS count FROM bible_chapter AS c JOIN bible_translation AS t ON t.translation_id = c.translation_id WHERE t.source_id = $1"],
    ["commentaryChapters", "SELECT COUNT(*)::int AS count FROM commentary_chapter WHERE source_id = $1"],
    ["bookIntroductions", "SELECT COUNT(*)::int AS count FROM book_introduction WHERE source_id = $1"],
    ["footnotes", "SELECT COUNT(*)::int AS count FROM footnote WHERE source_id = $1"],
    ["lexiconEntries", "SELECT COUNT(*)::int AS count FROM lexicon_entry WHERE source_id = $1"],
    ["sectionHeadings", "SELECT COUNT(*)::int AS count FROM section_heading WHERE source_id = $1"],
    ["searchDocuments", "SELECT COUNT(*)::int AS count FROM search_document WHERE source_id = $1"],
  ];

  for (const [label, sql] of queries) {
    try {
      const result = await database.query<{ count: number }>(sql, [sourceId]);
      const count = Number(result.rows[0]?.count ?? 0);
      if (count > 0) counts[label] = count;
    } catch {
      // Ignore missing optional tables in older test schemas.
    }
  }
  return counts;
}

function readDetailedMetadata(sqlite: DatabaseSync): {
  readonly details: Readonly<Record<string, string | number | null>>;
  readonly informationMarkdown: string | null;
} {
  const hasDetails = sqlite.prepare(
    "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'Details'",
  ).get();
  if (!hasDetails) return { details: {}, informationMarkdown: null };

  const raw = (sqlite.prepare("SELECT * FROM Details LIMIT 1").get() as Record<string, unknown> | undefined) ?? {};
  const details: Record<string, string | number | null> = {};
  let informationRaw: string | null = null;

  for (const [key, value] of Object.entries(raw)) {
    if (value === null || value === undefined) {
      details[key] = null;
    } else if (typeof value === "number" || typeof value === "bigint") {
      details[key] = Number(value);
    } else if (typeof value === "string") {
      if ((key.toLowerCase() === "information" || key.toLowerCase() === "comments") && value.trim() !== "") {
        informationRaw = value;
      }
      const clean = decodeEntities(value).replace(/\s+/g, " ").trim();
      details[key] = clean.length > 300 ? `${clean.slice(0, 300)}…` : clean;
    } else if (value instanceof Uint8Array) {
      details[key] = formatBlobPreview(value);
    } else {
      details[key] = String(value);
    }
  }

  const informationMarkdown = informationRaw ? markupToMarkdown(informationRaw) || null : null;
  return { details, informationMarkdown };
}

function pickDetailString(details: Readonly<Record<string, unknown>>, candidates: readonly string[]): string | null {
  for (const name of candidates) {
    const key = Object.keys(details).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
    const value = key ? details[key] : undefined;
    if (typeof value === "string") {
      const cleaned = decodeEntities(value).replace(/\s+/g, " ").trim();
      if (cleaned !== "") return cleaned;
    }
  }
  return null;
}

function formatSampleRow(row: Readonly<Record<string, unknown>>): Readonly<Record<string, string | number | null>> {
  const formatted: Record<string, string | number | null> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) {
      formatted[key] = null;
    } else if (typeof value === "number" || typeof value === "bigint") {
      formatted[key] = Number(value);
    } else if (typeof value === "string") {
      const compact = value.replace(/\s+/g, " ").trim();
      formatted[key] = compact.length > 220 ? `${compact.slice(0, 220)}…` : compact;
    } else if (value instanceof Uint8Array) {
      formatted[key] = formatBlobPreview(value);
    } else {
      formatted[key] = String(value);
    }
  }
  return formatted;
}

function formatBlobPreview(bytes: Uint8Array): string {
  const hex = Buffer.from(bytes.subarray(0, 12)).toString("hex");
  return `<BLOB ${bytes.byteLength} bytes: ${hex}${bytes.byteLength > 12 ? "…" : ""}>`;
}

function pragmaNumber(sqlite: DatabaseSync, name: string): number {
  const row = sqlite.prepare(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined;
  const first = row ? Object.values(row)[0] : 0;
  return typeof first === "number" ? first : Number(first ?? 0);
}

function pragmaText(sqlite: DatabaseSync, name: string): string {
  const row = sqlite.prepare(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined;
  const first = row ? Object.values(row)[0] : "";
  return typeof first === "string" ? first : String(first ?? "");
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replaceAll("\"", "\"\"")}"`;
}
