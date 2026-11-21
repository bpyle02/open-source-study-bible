import { describe, expect, it } from "vitest";
import { normalizeBookName, findBookByName } from "../src/books.js";

describe("book helpers", () => {
  it("normalizes book names", () => {
    expect(normalizeBookName("1 Kings")).toBe("1kings");
  });

  it("finds a book by display name", () => {
    expect(findBookByName("genesis")?.id).toBe("GEN");
  });
});
