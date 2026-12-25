import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importEswordModules } from "../src/importEswordModules.js";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "ossb-copy-esword-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function createModule(directoryName: string, fileName: string, encrypted: boolean): void {
  const database = new DatabaseSync(path.join(directoryName, fileName));
  try {
    if (encrypted) {
      database.exec("CREATE TABLE sqliteplus_license (Name TEXT UNIQUE)");
      database.exec("INSERT INTO sqliteplus_license (Name) VALUES ('e-Sword')");
    }
    database.exec("CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture BLOB_TEXT)");
    database.exec(
      encrypted
        ? "INSERT INTO Bible VALUES (1, 1, 1, X'01020304')"
        : "INSERT INTO Bible VALUES (1, 1, 1, 'Unlocked text')",
    );
    database.exec("CREATE TABLE Details (Title TEXT, Abbreviation TEXT)");
    database.exec(`INSERT INTO Details VALUES ('${encrypted ? "Locked" : "Unlocked"}', 'TST')`);
  } finally {
    database.close();
  }
}

describe("copying local e-Sword modules", () => {
  it("copies unlocked modules and skips product-key modules", async () => {
    const source = path.join(directory, "esword-install");
    const target = path.join(directory, "esword");
    await mkdir(source);
    await mkdir(target);
    createModule(source, "unlocked.bbli", false);
    createModule(source, "locked.bblx", true);

    const result = await importEswordModules(source, target);

    expect(result.copied).toEqual([{ name: "unlocked.bbli", id: "unlocked" }]);
    expect(result.skipped).toEqual([{
      name: "locked.bblx",
      reason: "encrypted/premium module; needs the publisher's unlocked copy",
    }]);
    expect(await readdir(target)).toEqual(["unlocked.bbli"]);
  });
});
