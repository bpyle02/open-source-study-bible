import userEvent from "@testing-library/user-event";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
        segments: [
          { text: "In the beginning God ", red: false, bold: false },
          {
            text: "created",
            red: false,
            bold: false,
            word: {
              text: "created",
              original: "בָּרָא",
              transliteration: "bara",
              strongs: ["H1254"],
              morphology: "H8804",
            },
          },
          { text: " ", red: false, bold: false },
          {
            text: "light",
            red: false,
            bold: false,
            word: {
              text: "light",
              original: "אוֹר",
              transliteration: "or",
              strongs: ["H216"],
              morphology: "Ncs",
            },
          },
          { text: ".", red: false, bold: false },
          { text: "1", red: false, bold: false, marker: "note" },
          { text: "99", red: false, bold: false, marker: "note" },
        ],
        footnotes: [],
      }, {
        number: 2,
        segments: [{ text: "Second verse.", red: false, bold: false }],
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

const MODULE_ACTIVE = {
  fileName: "BSB_1-2.bbli",
  sourceId: "bsb-1-2",
  extension: ".bbli",
  kind: "bible",
  formatLabel: "Bible (HTML, e-Sword 11+)",
  sizeBytes: 1_000_000,
  title: "Berean Study Bible",
  abbreviation: "BSB 1.2",
  sqliteAvailable: true,
  encrypted: false,
  supported: true,
  status: "active",
  inactiveCategory: null,
  inactiveReason: null,
  supersededBy: null,
  activeSource: {
    id: "bsb-1-2",
    kind: "bible",
    title: "BSB 1.2",
    author: null,
    licenseStatus: "verified-public-domain",
    releaseScope: "public",
    provenance: "e-Sword module (BSB_1-2.bbli)",
    attribution: null,
  },
};

const MODULE_INACTIVE = {
  fileName: "kjv.bblx",
  sourceId: "kjv",
  extension: ".bblx",
  kind: "bible",
  formatLabel: "Bible (RTF, e-Sword 9–10)",
  sizeBytes: 2_000_000,
  title: "King James Version",
  abbreviation: "KJV",
  sqliteAvailable: true,
  encrypted: true,
  supported: true,
  status: "inactive",
  inactiveCategory: "encrypted",
  inactiveReason: "Product-key encrypted / premium e-Sword module (Bible.Scripture). Replace with an unlocked copy from the publisher to import it.",
  supersededBy: null,
  activeSource: null,
};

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
          payload: { entries: [{ verse: null, verses: [], text: "Chapter overview text.", kind: "chapter" }, { verse: 1, verses: [1], text: "Creation is God’s work.", kind: "verse" }] },
        }],
      });
    }
    if (url.pathname === "/api/v1/introductions/GEN") {
      return jsonResponse({
        bookId: "GEN",
        introductions: [{
          source_id: "henry",
          title: "Matthew Henry",
          author: "Matthew Henry",
          book_id: "GEN",
          body: "Genesis overview.",
          attribution: "Matthew Henry.",
        }],
      });
    }
    if (url.pathname === "/api/v1/cross-references/GEN/1") {
      return jsonResponse({
        references: [{
          id: "ref1",
          source_id: "tsk",
          source_verse: 1,
          target_label: "John 1:1",
          votes: 1,
          attribution: "Treasury of Scripture Knowledge",
        }],
      });
    }
    if (url.pathname === "/api/v1/cross-reference-notes/GEN/1") return jsonResponse({ notes: [] });
    if (url.pathname === "/api/v1/footnotes/BSB/GEN/1") {
      return jsonResponse({
        footnotes: [{
          id: "fn1",
          note_id: 1,
          caller: "tn",
          body: "Translator note for creation.",
          reference_chapter: 1,
          reference_verse: 1,
          attribution: "NET Bible notes",
        }],
      });
    }
    if (url.pathname.startsWith("/api/v1/lexicon/")) {
      const code = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      return jsonResponse({
        code,
        entries: code === "H1254"
          ? [{ source_id: "btsctvm", title: "BDB/Thayer/Strong", code, definition: "to create, shape, form" }]
          : [],
      });
    }
    if (url.pathname === "/api/v1/modules") {
      return jsonResponse({
        directoryExists: true,
        activeBundleId: "bundle-test",
        distribution: "local",
        modules: [MODULE_ACTIVE, MODULE_INACTIVE],
      });
    }
    if (url.pathname.startsWith("/api/v1/modules/")) {
      return jsonResponse({
        ...MODULE_INACTIVE,
        sqliteInfo: { pageSize: 4096, pageCount: 3, encoding: "UTF-8", userVersion: 0, applicationId: 0 },
        details: { Title: "King James Version", Abbreviation: "KJV" },
        informationMarkdown: "Public domain.",
        importedCounts: null,
        tables: [{
          name: "Bible",
          rowCount: 31102,
          sql: "CREATE TABLE Bible (Book INT, Chapter INT, Verse INT, Scripture BLOB_TEXT)",
          columns: [{ cid: 0, name: "Scripture", declaredType: "BLOB_TEXT", storageKind: "blob", notNull: false, defaultValue: null, primaryKey: false }],
          indexes: [],
          sampleRows: [],
        }],
        schemaSql: "CREATE TABLE Bible (Book INT, Chapter INT, Verse INT, Scripture BLOB_TEXT);",
      });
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
  let fetchMock: ReturnType<typeof mockApi>;

  beforeEach(() => {
    localStorage.clear();
    fetchMock = mockApi();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("loads a passage and opens verse details with interlinear data", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Genesis 1" })).toBeInTheDocument();
    expect(screen.getByText(/In the beginning God/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Select verse 1" }));
    const details = await screen.findByRole("region", { name: "Verse details" });
    expect(within(details).getByRole("tab", { name: /Interlinear/ })).toHaveAttribute("aria-selected", "true");
    expect(within(details).getByText("בָּרָא")).toBeInTheDocument();
    expect(within(details).getByText("bara")).toBeInTheDocument();
    expect(within(details).getByText("H1254")).toBeInTheDocument();
    expect(within(details).getByText("H8804")).toBeInTheDocument();
    expect(await within(details).findByText(/to create, shape, form/)).toBeInTheDocument();

    await user.hover(within(details).getByRole("button", { name: "Strong's H1254 definition" }));
    expect(await within(details).findByRole("tooltip")).toHaveTextContent(/to create, shape, form/);
  });

  it("opens verse details from the verse text and keeps them inside the Bible pane", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByText(/In the beginning God/));
    const details = await screen.findByRole("region", { name: "Verse details" });
    expect(document.getElementById("reader")).toContainElement(details);
  });

  it("shows interlinear data only for the clicked word", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(/In the beginning God/);

    await user.click(screen.getByRole("button", { name: "Interlinear details for created" }));
    const details = await screen.findByRole("region", { name: "Verse details" });
    expect(within(details).getByText("בָּרָא")).toBeInTheDocument();
    expect(within(details).queryByText("אוֹר")).not.toBeInTheDocument();
  });

  it("shows Bible footnotes, not commentary, in the footnotes tab and labels callers by type", async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByRole("button", { name: "Open note tn for verse 1" })).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: /Open note 99/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Select verse 1" }));
    const details = await screen.findByRole("region", { name: "Verse details" });

    await user.click(within(details).getByRole("tab", { name: /Footnotes/ }));
    expect(within(details).getByText("Translator note for creation.")).toBeInTheDocument();
    expect(within(details).queryByText("Creation is God’s work.")).not.toBeInTheDocument();
  });

  it("shows only one commentary scope at a time", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Chapter overview text.")).toBeInTheDocument();
    expect(screen.queryByText("Genesis overview.")).not.toBeInTheDocument();
    expect(screen.queryByText("Creation is God’s work.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Chapter comments" })).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Book comments" }));
    expect(await screen.findByText("Genesis overview.")).toBeInTheDocument();
    expect(screen.queryByText("Chapter overview text.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Book comments" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Chapter comments" })).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByRole("button", { name: "Verse comments" }));
    expect(await screen.findByText("Creation is God’s work.")).toBeInTheDocument();
    expect(screen.queryByText("Genesis overview.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Chapter comments" }));
    expect(await screen.findByText("Chapter overview text.")).toBeInTheDocument();
    expect(screen.queryByText("Creation is God’s work.")).not.toBeInTheDocument();

    // Selecting a verse switches the default chapter view to verse comments.
    await user.click(screen.getByRole("button", { name: "Select verse 1" }));
    await user.click(within(await screen.findByRole("region", { name: "Verse details" })).getByRole("button", { name: "Close verse details" }));
    expect(screen.getByRole("button", { name: "Verse comments" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Chapter comments" })).toHaveAttribute("aria-pressed", "false");
  });

  it("routes a reference search to the passage and keeps the commentary pane", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Search" }));
    const input = await screen.findByRole("textbox", { name: /search passages/i });
    fireEvent.change(input, { target: { value: "Genesis 1:1" } });
    await user.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Select verse 1" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Study sources" })).toBeInTheDocument();
  });

  it("saves chapter notes locally and switches to verse notes when a verse is selected", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Notes pane" }));
    const editor = await screen.findByRole("textbox", { name: "Genesis 1 notes in Markdown" });
    await user.type(editor, "Light first");
    expect(JSON.parse(localStorage.getItem("ossb-notes-v1") ?? "{}")).toMatchObject({
      "chapter:GEN:1": { body: "Light first" },
    });

    await user.click(await screen.findByRole("button", { name: "Select verse 1" }));
    await user.click(within(await screen.findByRole("region", { name: "Verse details" })).getByRole("button", { name: "Close verse details" }));
    expect(await screen.findByRole("textbox", { name: "Genesis 1:1 notes in Markdown" })).toHaveValue("");
    expect(screen.getByRole("tab", { name: "Verse" })).toHaveAttribute("aria-selected", "true");
  });

  it("does not refetch chapter studies when only the verse changes", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(/In the beginning God/);

    const commentaryCalls = () => fetchMock.mock.calls.filter(
      ([input]) => String(input).includes("/api/v1/commentaries/"),
    ).length;
    const before = commentaryCalls();

    await user.click(await screen.findByRole("button", { name: "Select verse 1" }));
    await screen.findByRole("region", { name: "Verse details" });

    expect(commentaryCalls()).toBe(before);
  });

  it("toggles interlinear display between tap and inline in the settings menu", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText(/In the beginning God/);
    expect(screen.getByRole("button", { name: "Interlinear details for created" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Settings" }));
    const group = await screen.findByRole("radiogroup", { name: "Interlinear display" });
    expect(within(group).getByRole("radio", { name: /Show on tap or click/ })).toHaveAttribute("aria-checked", "true");

    await user.click(within(group).getByRole("radio", { name: /Show everything inline/ }));
    expect(within(group).getByRole("radio", { name: /Show everything inline/ })).toHaveAttribute("aria-checked", "true");
    expect(JSON.parse(localStorage.getItem("ossb-settings-v1") ?? "{}")).toMatchObject({ interlinearMode: "inline" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("בָּרָא")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Interlinear details for created" })).not.toBeInTheDocument();

    // Inline mode suppresses the interlinear-only popup but a verse with
    // footnotes still opens the details on the Footnotes tab.
    await user.click(screen.getByRole("button", { name: "Select verse 1" }));
    const details = await screen.findByRole("region", { name: "Verse details" });
    expect(within(details).getByRole("tab", { name: /Footnotes/ })).toHaveAttribute("aria-selected", "true");
  });

  it("switches between paragraph and verse-by-verse layouts in settings", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("Second verse.");

    const paragraph = screen.getByText("Second verse.").closest("p")!;
    expect(paragraph.querySelectorAll("[data-verse]")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Settings" }));
    const group = await screen.findByRole("radiogroup", { name: "Bible layout" });
    expect(within(group).getByRole("radio", { name: /Paragraph layout/ })).toHaveAttribute("aria-checked", "true");
    await user.click(within(group).getByRole("radio", { name: /Verse by verse/ }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    const verse = screen.getByText("Second verse.").closest("p")!;
    expect(verse.querySelectorAll("[data-verse]")).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem("ossb-settings-v1") ?? "{}")).toMatchObject({ bibleLayout: "verse" });
  });

  it("shows reference markers for the verse and lists them in the popup", async () => {
    const user = userEvent.setup();
    render(<App />);

    const marker = await screen.findByRole("button", { name: "Cross-references for this verse (verse 1)" });
    await user.click(marker);
    const details = await screen.findByRole("region", { name: "Verse details" });
    await user.click(within(details).getByRole("tab", { name: /References/ }));
    expect(within(details).getByText("John 1:1")).toBeInTheDocument();
  });

  it("opens module management from settings and inspects a module schema", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(await screen.findByRole("button", { name: "Manage modules" }));

    expect(await screen.findByText("Berean Study Bible")).toBeInTheDocument();
    expect(screen.getByText("1 active")).toBeInTheDocument();
    expect(screen.getByText("1 inactive")).toBeInTheDocument();
    expect(screen.getByText(/Product-key encrypted/)).toBeInTheDocument();

    await user.click(screen.getByText("King James Version"));
    expect(await screen.findByText(/CREATE TABLE Bible/)).toBeInTheDocument();
    expect(screen.getByText("Scripture")).toBeInTheDocument();
    expect(screen.getByText(/rows · 1 columns/)).toBeInTheDocument();
  });

  it("renders Markdown headings and GFM tables in the notes preview", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: "Notes pane" }));
    const editor = await screen.findByRole("textbox", { name: "Genesis 1 notes in Markdown" });
    await user.click(editor);
    await user.paste("# This is a test\n\n| a | b |\n| - | - |\n| 1 | 2 |");
    await user.click(screen.getByRole("button", { name: "Preview" }));

    expect(screen.getByRole("heading", { level: 1, name: "This is a test" })).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("resizes the Bible and study panes from the divider with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<App />);

    const divider = await screen.findByRole("separator", { name: "Resize Bible and study panes" });
    expect(divider).toHaveAttribute("aria-valuenow", "62");
    divider.focus();
    await user.keyboard("{ArrowRight}");
    expect(divider).toHaveAttribute("aria-valuenow", "64");
    await user.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    expect(divider).toHaveAttribute("aria-valuenow", "58");
    expect(screen.getByRole("heading", { name: /Genesis/ })).toBeInTheDocument();
  });
});
