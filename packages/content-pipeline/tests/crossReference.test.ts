import { gzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importCrossReferenceArchive } from "../src/crossReference.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("importCrossReferenceArchive", () => {
  it("parses references, ranges, and notes", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-crossref-"));
    const filePath = path.join(temporaryDirectory, "demo.json.gz");
    const archive = {
      source: "demo",
      label: "Demo",
      references: [
        { source: "GEN.1.1", target: "GEN.1.2", votes: 3 },
        { source: "GEN.1.1", target: "GEN.1.3-GEN.1.4", votes: 1 },
      ],
      notes: [{ source: "GEN.1.1", text: "Note" }],
    };
    await writeFile(filePath, gzipSync(JSON.stringify(archive)));

    const imported = importCrossReferenceArchive(filePath);

    expect(imported.id).toBe("demo");
    expect(imported.references).toHaveLength(2);
    expect(imported.references[1]?.target.end).toEqual({ bookId: "GEN", chapter: 1, verse: 4 });
    expect(imported.notes[0]?.text).toBe("Note");
  });
});
