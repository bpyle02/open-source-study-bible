import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.js";

const library = {
  bundle_id: "bundle-test",
  sources: [{ id: "henry", kind: "commentary", title: "Matthew Henry", author: "Matthew Henry", license_status: "verified-public-domain", release_scope: "public", attribution: "Matthew Henry." }],
  translations: [{ id: "BSB", title: "Berean Standard Bible" }],
};

const books = {
  books: [{ id: "GEN", name: "Genesis", order_index: 1, chapters: [1, 2] }],
};

const chapter = {
  translation_id: "BSB",
  book_id: "GEN",
  chapter: 1,
  title: "Genesis 1",
  attribution: "Berean Standard Bible.",
  payload: {
    bookId: "GEN",
    bookName: "Genesis",
    chapter: 1,
    heading: "Genesis 1",
    blocks: [{
      type: "paragraph",
      verses: [{
        number: 1,
        segments: [{ text: "In the beginning God created.", red: false, bold: false }],
        footnotes: [],
      }],
    }],
  },
};

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function mockApi() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/v1/library") return jsonResponse(library);
    if (url.pathname === "/api/v1/bibles/BSB/books") return jsonResponse(books);
    if (url.pathname === "/api/v1/bibles/BSB/GEN/1") return jsonResponse(chapter);
    if (url.pathname === "/api/v1/commentaries/GEN/1") {
      return jsonResponse({
        commentaries: [{
          source_id: "henry",
          title: "Matthew Henry",
          author: "Matthew Henry",
          book_id: "GEN",
          chapter: 1,
          attribution: "Matthew Henry.",
          payload: { entries: [{ verse: 1, verses: [1], text: "Creation is God’s work.", kind: "verse" }] },
        }],
      });
    }
    if (url.pathname === "/api/v1/cross-references/GEN/1") {
      return jsonResponse({ references: [{ id: "ref1", source_id: "tsk", source_verse: 1, target_label: "John 1:1", votes: 1 }] });
    }
    if (url.pathname === "/api/v1/cross-reference-notes/GEN/1") return jsonResponse({ notes: [] });
    if (url.pathname === "/api/v1/footnotes/BSB/GEN/1") return jsonResponse({ footnotes: [] });
    if (url.pathname === "/api/v1/sermons/GEN/1") return jsonResponse({ sermons: [] });
    if (url.pathname === "/api/v1/interlinear/GEN/1/1") {
      return jsonResponse({ words: [{ position: 1, text: "בראשית", transliteration: "bereshit", gloss: "beginning", strongs: ["H7225"], language: "Hebrew" }] });
    }
    if (url.pathname === "/api/v1/search") {
      return jsonResponse({
        type: "passage",
        reference: {
          book: { id: "GEN", name: "Genesis" },
          startChapter: 1,
          startVerse: 1,
          endChapter: 1,
          endVerse: 1,
        },
        results: [{ documentId: "bible:BSB:GEN:1:1", kind: "bible", sourceId: "bsb", title: "Genesis 1:1", body: "In the beginning God created." }],
        next: null,
        hasMore: false,
      });
    }
    return new Response(JSON.stringify({ error: `Unhandled test route ${url.pathname}` }), { status: 404 });
  });
}

describe("reader client", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockApi());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("loads a passage and its study sources with accessible verse selection", async () => {
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Genesis 1" })).toBeInTheDocument();
    expect(screen.getByText("In the beginning God created.")).toBeInTheDocument();
    await userClick(screen.getByRole("button", { name: "Select verse 1" }));

    await userClick(screen.getByRole("tab", { name: "Commentary" }));
    expect(await screen.findByText("Creation is God’s work.")).toBeInTheDocument();

    await userClick(screen.getByRole("tab", { name: "Interlinear" }));
    expect(await screen.findByText("bereshit · beginning")).toBeInTheDocument();
    expect(screen.getByText("H7225")).toBeInTheDocument();
  });

  it("routes a reference search to the passage and exposes source tabs", async () => {
    render(<App />);

    const input = await screen.findByRole("textbox", { name: "Search passages, phrases, and Strong’s numbers" });
    fireEvent.change(input, { target: { value: "Genesis 1:1" } });
    await userClick(screen.getByRole("button", { name: "Search" }));

    expect(await screen.findByText("Genesis 1:1", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select verse 1" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("tablist", { name: "Study source categories" })).toBeInTheDocument();
  });
});

async function userClick(element: HTMLElement): Promise<void> {
  fireEvent.click(element);
  await waitFor(() => expect(element).toBeInTheDocument());
}
