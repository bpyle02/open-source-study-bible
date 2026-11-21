import { gzipSync } from "node:zlib";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importSermonArchive } from "../src/sermon.js";

let temporaryDirectory: string | null = null;

afterEach(async () => {
  if (temporaryDirectory !== null) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = null;
  }
});

describe("importSermonArchive", () => {
  it("normalizes sermon references", async () => {
    temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "ossb-sermon-"));
    const filePath = path.join(temporaryDirectory, "demo.json.gz");
    const archive = {
      metadata: { title: "Demo", author: "Author", date_written: "2026" },
      sermons: [
        {
          title: "Sermon",
          author: "Author",
          date_written: "2026",
          text: "Text",
          references: [{ book: "Genesis", chapter: 1, verse: 1 }],
        },
      ],
    };
    await writeFile(filePath, gzipSync(JSON.stringify(archive)));

    const imported = importSermonArchive(filePath, "demo");

    expect(imported.sermons).toHaveLength(1);
    expect(imported.sermons[0]?.references[0]?.bookId).toBe("GEN");
  });
});
