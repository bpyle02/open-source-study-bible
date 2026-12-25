import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PostgresQueryClient } from "@ossb/search";
import {
  inspectEswordModule,
  InvalidModuleNameError,
  listEswordModules,
} from "../src/eswordModules.js";

const SERVED_SCOPE = "s.release_scope = 'public'";

let directory: string;
let eswordDirectory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "ossb-modules-"));
  eswordDirectory = path.join(directory, "esword");
  await mkdir(eswordDirectory);
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function createModule(fileName: string, statements: readonly string[]): void {
  const database = new DatabaseSync(path.join(eswordDirectory, fileName));
  try {
    for (const statement of statements) database.exec(statement);
  } finally {
    database.close();
  }
}

function fakeDatabase(options: { active?: boolean } = {}): PostgresQueryClient {
  const active = options.active ?? true;
  return {
    async query<Row extends Record<string, unknown>>(sql: string) {
      if (sql.includes("FROM active_library")) {
        return {
          rows: (active ? [{ bundle_id: "bundle-test", distribution: "local" }] : []) as Row[],
        };
      }
      if (sql.includes("FROM library_source")) {
        return {
          rows: (active
            ? [{
                id: "readable",
                kind: "bible",
                title: "Readable Bible",
                author: null,
                license_status: "unresolved",
                release_scope: "unresolved",
                provenance: "test module",
                attribution: null,
              }]
            : []) as Row[],
        };
      }
      return { rows: [] as Row[] };
    },
  };
}

describe("e-Sword module management", () => {
  it("marks imported modules active and explains why others are inactive", async () => {
    createModule("readable.bbli", [
      "CREATE TABLE Details (Title TEXT, Abbreviation TEXT)",
      "INSERT INTO Details VALUES ('Readable Bible', 'RDB')",
      "CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture TEXT)",
      "INSERT INTO Bible VALUES (1, 1, 1, 'In the beginning')",
    ]);
    createModule("locked.bblx", [
      "CREATE TABLE sqliteplus_license (Name TEXT UNIQUE)",
      "INSERT INTO sqliteplus_license VALUES ('e-Sword')",
      "CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture BLOB_TEXT)",
      "INSERT INTO Bible VALUES (1, 1, 1, X'0102030405060708')",
    ]);
    createModule("dup.bbli", ["CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture TEXT)"]);
    createModule("dup.bblx", ["CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture TEXT)"]);
    createModule("notes.refx", ["CREATE TABLE Reference (Chapter TEXT, Content TEXT)"]);
    await writeFile(path.join(eswordDirectory, "README.md"), "ignored");

    const response = await listEswordModules(eswordDirectory, fakeDatabase(), SERVED_SCOPE);
    const byName = new Map(response.modules.map((module) => [module.fileName, module]));

    expect([...byName.keys()]).toEqual([
      "dup.bbli", "dup.bblx", "locked.bblx", "notes.refx", "readable.bbli",
    ]);
    expect(byName.get("readable.bbli")).toMatchObject({
      status: "active",
      inactiveReason: null,
      activeSource: { id: "readable", licenseStatus: "unresolved" },
    });
    expect(byName.get("locked.bblx")).toMatchObject({
      status: "inactive",
      encrypted: true,
      inactiveCategory: "encrypted",
    });
    expect(byName.get("locked.bblx")?.inactiveReason).toMatch(/Product-key encrypted/);
    expect(byName.get("dup.bblx")).toMatchObject({
      status: "inactive",
      inactiveCategory: "superseded",
      supersededBy: "dup.bbli",
    });
    expect(byName.get("notes.refx")).toMatchObject({
      status: "inactive",
      inactiveCategory: "unsupported",
    });
    expect(byName.get("notes.refx")?.inactiveReason).toMatch(/No importer/);
    expect(response).toMatchObject({ directoryExists: true, distribution: "local", activeBundleId: "bundle-test" });
  });

  it("reports release gating when a readable module is not in the public bundle", async () => {
    createModule("readable.bbli", ["CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture TEXT)"]);

    const response = await listEswordModules(eswordDirectory, fakeDatabase({ active: false }), SERVED_SCOPE);
    expect(response.modules[0]).toMatchObject({ status: "inactive", inactiveCategory: "not-imported" });
    expect(response.modules[0]?.inactiveReason).toMatch(/No library bundle/);
  });

  it("returns metadata, tables, column types, and the DDL schema for a module", async () => {
    createModule("readable.bbli", [
      "CREATE TABLE Details (Title TEXT, Abbreviation TEXT, Information TEXT)",
      "INSERT INTO Details VALUES ('Readable Bible', 'RDB', '<p>Public <b>domain</b>.</p>')",
      "CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture TEXT)",
      "CREATE INDEX BibleLookup ON Bible (Book, Chapter, Verse)",
      "INSERT INTO Bible VALUES (1, 1, 1, 'In the beginning')",
    ]);

    const detail = await inspectEswordModule(eswordDirectory, "readable.bbli", fakeDatabase(), SERVED_SCOPE);
    expect(detail).not.toBeNull();
    expect(detail).toMatchObject({
      fileName: "readable.bbli",
      status: "active",
      abbreviation: "RDB",
      informationMarkdown: "Public **domain**.",
      sqliteInfo: { encoding: "UTF-8" },
    });
    expect(detail!.sqliteInfo!.pageSize).toBeGreaterThan(0);
    const bible = detail!.tables.find((table) => table.name === "Bible");
    expect(bible).toMatchObject({ rowCount: 1 });
    expect(bible?.columns.map((column) => column.name)).toEqual(["Book", "Chapter", "Verse", "Scripture"]);
    expect(bible?.indexes.map((index) => index.name)).toContain("BibleLookup");
    expect(detail!.schemaSql).toContain("CREATE TABLE Bible");
    expect(detail!.schemaSql).toContain("CREATE INDEX BibleLookup");
  });

  it("rejects path traversal and unknown modules", async () => {
    await expect(inspectEswordModule(eswordDirectory, "..\\secret.bblx", fakeDatabase(), SERVED_SCOPE))
      .rejects.toBeInstanceOf(InvalidModuleNameError);
    await expect(inspectEswordModule(eswordDirectory, "missing.bbli", fakeDatabase(), SERVED_SCOPE))
      .resolves.toBeNull();
  });
});
