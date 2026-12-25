import { afterEach, describe, expect, it, vi } from "vitest";
import { loadLexicon, setLexiconSources } from "./lexicon.js";

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("lexicon loader", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("retries empty lookups and drops the cache when lexicon sources change", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ code: "G3056", entries: [] }))
      .mockResolvedValueOnce(jsonResponse({
        code: "G3056",
        entries: [{ source_id: "thayer", title: "Thayer's", code: "G3056", definition: "word" }],
      }))
      .mockResolvedValueOnce(jsonResponse({
        code: "G3056",
        entries: [{ source_id: "thayer", title: "Thayer's", code: "G3056", definition: "updated" }],
      }));
    vi.stubGlobal("fetch", fetchMock);

    // A lexicon added after an empty answer must be picked up: the empty
    // result is not cached.
    expect(await loadLexicon("G3056")).toEqual([]);
    expect((await loadLexicon("G3056"))[0]?.definition).toBe("word");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Non-empty results are cached for the session.
    expect((await loadLexicon("G3056"))[0]?.definition).toBe("word");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // A changed lexicon set invalidates cached definitions.
    setLexiconSources(["thayer", "strongsplus"]);
    expect((await loadLexicon("G3056"))[0]?.definition).toBe("updated");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
