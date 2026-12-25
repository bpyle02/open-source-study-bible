import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importBibleArchive } from "../src/bible.js";
import { importCommentaryArchive } from "../src/commentary.js";
import { importEswordBible, importEswordCommentary, importEswordHeadings, importEswordLexicon, isEswordModuleEncrypted } from "../src/esword.js";
import { markupToMarkdown, parseEswordMarkup } from "../src/eswordMarkup.js";
import { discoverSources } from "../src/sources.js";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "ossb-esword-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function createModule(fileName: string, statements: readonly string[]): string {
  const filePath = path.join(directory, fileName);
  const database = new DatabaseSync(filePath);
  try {
    for (const statement of statements) database.exec(statement);
  } finally {
    database.close();
  }
  return filePath;
}

const BIBLE_STATEMENTS = [
  "CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture TEXT)",
  "CREATE TABLE Details (Title TEXT, Abbreviation TEXT, Information TEXT, VersionDate TEXT, PublishDate TEXT)",
  "INSERT INTO Details VALUES ('Test Bible', 'tst', 'info', '2001', '2002')",
  "INSERT INTO Bible VALUES (1, 1, 0, 'The Creation')",
  "INSERT INTO Bible VALUES (1, 1, 1, 'In the <FB>beginning<Fb> <FR>God<Fr> created.')",
  "INSERT INTO Bible VALUES (1, 1, 2, '<CM>The earth was &amp; without form.<RF>Heb. formless<Rf>')",
  "INSERT INTO Bible VALUES (1, 1, 3, '<TS>Light<Ts>And God said, <i>Let there be light</i>.')",
  "INSERT INTO Bible VALUES (1, 2, 1, 'Thus the heavens<BR>were finished.')",
  "INSERT INTO Bible VALUES (2, 1, 1, 'Book two verse one.')",
];

describe("e-Sword markup", () => {
  it("reads e-Sword inline codes and HTML tags", () => {
    expect(parseEswordMarkup("<FB>bold<Fb> <FR>red<Fr><br><b>strong</b>")).toEqual([
      { type: "text", text: "bold", bold: true, italic: false, red: false },
      { type: "text", text: " ", bold: false, italic: false, red: false },
      { type: "text", text: "red", bold: false, italic: false, red: true },
      { type: "break" },
      { type: "text", text: "strong", bold: true, italic: false, red: false },
    ]);
  });

  it("captures headings and footnotes as their own tokens", () => {
    expect(parseEswordMarkup("A<TS>Title<Ts>B<RF>note<Rf>")).toEqual([
      { type: "text", text: "A", bold: false, italic: false, red: false },
      { type: "heading", text: "Title" },
      { type: "text", text: "B", bold: false, italic: false, red: false },
      { type: "footnote", text: "note" },
    ]);
  });

  it("decodes entities so literal ampersands survive", () => {
    expect(markupToMarkdown("Faith &amp; works &lt;b&gt;")).toBe("Faith & works <b>");
  });

  it("converts RTF from x-variant modules", () => {
    const rtf = "{\\rtf1\\ansi{\\fonttbl{\\f0 Times;}}{\\colortbl;\\red255\\green0\\blue0;\\red0\\green0\\blue0;}"
      + "\\b Bold\\b0 \\cf1 Red\\cf2  text\\par Next \\'e9 done}";
    const tokens = parseEswordMarkup(rtf);
    expect(tokens.filter((token) => token.type === "text" && token.bold).map((token) => token.type === "text" ? token.text : "")).toEqual(["Bold"]);
    expect(tokens.some((token) => token.type === "text" && token.red && token.text.includes("Red"))).toBe(true);
    expect(tokens.some((token) => token.type === "paragraph")).toBe(true);
    expect(tokens.some((token) => token.type === "text" && token.text.includes("Next"))).toBe(true);
  });

  it("keeps red letters and supplied-word italics", () => {
    expect(parseEswordMarkup("<red>Jesus</red> <gra>said</gra>")).toEqual([
      { type: "text", text: "Jesus", bold: false, italic: false, red: true },
      { type: "text", text: " ", bold: false, italic: false, red: false },
      { type: "text", text: "said", bold: false, italic: true, red: false },
    ]);
  });

  it("treats e-Sword heading colour as a section heading", () => {
    expect(parseEswordMarkup("{\\cf10\\b\\i Prayer and the Parable} \\par Then Jesus told them.")).toEqual([
      { type: "heading", text: "Prayer and the Parable" },
      { type: "text", text: " ", bold: false, italic: false, red: false },
      { type: "paragraph" },
      { type: "text", text: "Then Jesus told them.", bold: false, italic: false, red: false },
    ]);
  });

  it("turns RTF superscript callers into note markers", () => {
    expect(parseEswordMarkup("In the beginning{\\cf6\\super 1} God")).toEqual([
      { type: "text", text: "In the beginning", bold: false, italic: false, red: false },
      { type: "note", text: "1" },
      { type: "text", text: " God", bold: false, italic: false, red: false },
    ]);
  });

  it("converts RTF fragments without an rtf header and scopes formatting to groups", () => {
    expect(parseEswordMarkup("\\par {\\b Bold} plain {\\i italic} end")).toEqual([
      { type: "paragraph" },
      { type: "text", text: "Bold", bold: true, italic: false, red: false },
      { type: "text", text: " plain ", bold: false, italic: false, red: false },
      { type: "text", text: "italic", bold: false, italic: true, red: false },
      { type: "text", text: " end", bold: false, italic: false, red: false },
    ]);
    expect(parseEswordMarkup(" {\\cf8\\b\\i The Creation} \\par \\tab In the beginning").map((token) =>
      token.type === "text" ? token.text : `<${token.type}>`)).toEqual([
      " ",
      "The Creation",
      " ",
      "<paragraph>",
      " In the beginning",
    ]);
  });
});

describe("e-Sword Bible modules", () => {
  it("imports verses, headings, paragraphs, footnotes, and formatting", () => {
    const filePath = createModule("tst.bbli", BIBLE_STATEMENTS);
    const translation = importEswordBible(filePath);

    expect(translation.translationId).toBe("TST");
    expect(translation.books).toEqual([{ id: "GEN", name: "Genesis" }, { id: "EXO", name: "Exodus" }]);
    expect(translation.chapters.map((chapter) => `${chapter.bookId} ${chapter.chapter}`)).toEqual(["GEN 1", "GEN 2", "EXO 1"]);

    const genesisOne = translation.chapters[0]!;
    expect(genesisOne.heading).toBe("Genesis 1");
    expect(genesisOne.blocks[0]).toEqual({ type: "heading", text: "The Creation" });

    const paragraphs = genesisOne.blocks.filter((block) => block.type === "paragraph");
    expect(paragraphs).toHaveLength(3);
    const [verseOne] = paragraphs[0]!.verses!;
    expect(verseOne!.number).toBe(1);
    expect(verseOne!.segments.map((segment) => segment.text).join("")).toBe("In the beginning God created.");
    expect(verseOne!.segments.find((segment) => segment.text === "beginning")?.bold).toBe(true);
    expect(verseOne!.segments.find((segment) => segment.text === "God")?.red).toBe(true);

    const verseTwo = paragraphs[1]!.verses![0]!;
    expect(verseTwo.number).toBe(2);
    expect(verseTwo.segments.map((segment) => segment.text).join("")).toBe("The earth was & without form.");
    expect(verseTwo.footnotes).toEqual(["Heb. formless"]);

    expect(genesisOne.blocks).toContainEqual({ type: "heading", text: "Light" });
    const verseThree = paragraphs[2]!.verses![0]!;
    expect(verseThree.number).toBe(3);
    expect(verseThree.segments.map((segment) => segment.text).join("")).toBe("And God said, Let there be light.");
  });

  it("imports interlinear table cells with original text, transliteration, and codes", () => {
    const filePath = createModule("int.bbli", [
      "CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture TEXT)",
      "CREATE TABLE Details (Title TEXT, Abbreviation TEXT)",
      "INSERT INTO Details VALUES ('Interlinear', 'INT')",
      "INSERT INTO Bible VALUES (1, 1, 1, '<table><tr><td><m> In the beginning</m><br> <num>H7225</num><br> <sup><font color=''blue''><small>PrepbNfs</small></font></sup><br> <sup><font color=''grey''> bə·rê·šîṯ</font></sup><br> <sup><font color=''olive''> בְּרֵאשִׁית </font></sup><br> </td><td><m> created</m><br> <num>H1254</num><br> <num>H8804</num></td></tr></table>')",
    ]);

    const translation = importEswordBible(filePath);
    const verse = translation.chapters[0]!.blocks[0]!.verses![0]!;
    expect(verse.segments[0]!.word).toEqual({
      text: "In the beginning",
      original: "בְּרֵאשִׁית",
      transliteration: "bə·rê·šîṯ",
      strongs: ["H7225"],
      morphology: "PrepbNfs",
    });
    expect(verse.segments[1]!.word).toMatchObject({ strongs: ["H1254"], morphology: "H8804" });
    expect(verse.segments.map((segment) => segment.text).join("")).toBe("In the beginning created");
  });

  it("keeps note callers as markers in the verse text", () => {
    const filePath = createModule("notes.bbli", [
      "CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture TEXT)",
      "INSERT INTO Bible VALUES (1, 1, 1, 'Text{\\super 1} more')",
    ]);
    const verse = importEswordBible(filePath).chapters[0]!.blocks[0]!.verses![0]!;
    expect(verse.segments).toContainEqual({ text: "1", red: false, bold: false, marker: "note" });
  });

  it("is selected by importBibleArchive for e-Sword files", () => {
    const filePath = createModule("tst.bbli", BIBLE_STATEMENTS);
    expect(importBibleArchive(filePath).translationId).toBe("TST");
  });

  it("reports missing columns with the module path", () => {
    const filePath = createModule("broken.bbli", [
      "CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER)",
    ]);
    expect(() => importEswordBible(filePath)).toThrow(/missing column\(s\): Scripture/);
  });

  it("detects and refuses product-key encrypted modules", () => {
    const filePath = path.join(directory, "locked.bblx");
    const database = new DatabaseSync(filePath);
    try {
      database.exec("CREATE TABLE sqliteplus_license (Name TEXT UNIQUE)");
      database.exec("INSERT INTO sqliteplus_license (Name) VALUES ('e-Sword')");
      database.exec("CREATE TABLE Bible (Book INTEGER, Chapter INTEGER, Verse INTEGER, Scripture BLOB_TEXT)");
      database.exec("INSERT INTO Bible VALUES (1, 1, 1, X'01020304')");
      database.exec("CREATE TABLE Details (Title TEXT, Abbreviation TEXT)");
      database.exec("INSERT INTO Details VALUES ('Locked', 'LOCK')");
    } finally {
      database.close();
    }

    expect(isEswordModuleEncrypted(filePath)).toBe(true);
    expect(() => importEswordBible(filePath)).toThrow(/encrypted\/premium|sqliteplus_license/);
  });
});

describe("e-Sword section headings", () => {
  it("imports the shared headings database", () => {
    const filePath = createModule("headings.en", [
      "CREATE TABLE Headings (Book INT, Chapter INT, Verse INT, Title NVARCHAR(50))",
      "INSERT INTO Headings VALUES (1, 1, 1, 'The Creation of the World')",
      "INSERT INTO Headings VALUES (1, 2, 4, 'The Creation of Man and Woman')",
      "INSERT INTO Headings VALUES (40, 5, 1, 'The Sermon on the Mount')",
    ]);

    expect(importEswordHeadings(filePath).entries).toEqual([
      { bookId: "GEN", chapter: 1, verse: 1, title: "The Creation of the World" },
      { bookId: "GEN", chapter: 2, verse: 4, title: "The Creation of Man and Woman" },
      { bookId: "MAT", chapter: 5, verse: 1, title: "The Sermon on the Mount" },
    ]);
  });
});

describe("e-Sword lexicon modules", () => {
  it("imports entries keyed by Strong's and morphology codes", () => {
    const filePath = createModule("tst.lexi", [
      "CREATE TABLE Details (Title TEXT, Abbreviation TEXT)",
      "INSERT INTO Details VALUES ('Test Lexicon', 'TL')",
      "CREATE TABLE Lexicon (Topic TEXT, Definition TEXT)",
      "INSERT INTO Lexicon VALUES ('H7225', '<b>beginning</b>')",
      "INSERT INTO Lexicon VALUES ('H8804', '<i>Qal perfect</i>')",
      "INSERT INTO Lexicon VALUES ('H9999', '')",
    ]);

    const lexicon = importEswordLexicon(filePath, "test-lexicon");
    expect(lexicon).toMatchObject({ id: "test-lexicon", title: "Test Lexicon", abbreviation: "TL" });
    expect(lexicon.entries).toEqual([
      { topic: "H7225", definition: "**beginning**" },
      { topic: "H8804", definition: "*Qal perfect*" },
    ]);
  });
});

describe("e-Sword commentary modules", () => {
  it("separates book, chapter, verse, and passage comments", () => {
    const filePath = createModule("tst.cmti", [
      "CREATE TABLE Commentary (Book INTEGER, ChapterBegin INTEGER, VerseBegin INTEGER, ChapterEnd INTEGER, VerseEnd INTEGER, Comments TEXT)",
      "CREATE TABLE Details (Title TEXT, Abbreviation TEXT, Information TEXT, VersionDate TEXT, PublishDate TEXT)",
      "INSERT INTO Details VALUES ('Test Commentary', 'tc', '', '', '1875')",
      "INSERT INTO Commentary VALUES (1, 0, 0, 0, 0, '<FB>Genesis<Fb> introduction.')",
      "INSERT INTO Commentary VALUES (1, 1, 0, 0, 0, 'Chapter one overview.')",
      "INSERT INTO Commentary VALUES (1, 1, 1, 1, 1, 'Verse one comment.')",
      "INSERT INTO Commentary VALUES (1, 1, 2, 1, 4, 'Comment on verses two to four.')",
      "INSERT INTO Commentary VALUES (1, 2, 5, 3, 1, 'Cross-chapter range.')",
    ]);

    const commentary = importEswordCommentary(filePath, "test-commentary");
    expect(commentary.title).toBe("Test Commentary");
    expect(commentary.dateWritten).toBe("1875");
    expect(commentary.bookIntroductions).toEqual([{ bookId: "GEN", text: "**Genesis** introduction." }]);

    const [chapterOne, chapterTwo] = commentary.chapters;
    expect(chapterOne!.entries.map((entry) => entry.kind)).toEqual(["chapter", "verse", "passage"]);
    expect(chapterOne!.entries[0]).toMatchObject({ verse: null, verses: [], text: "Chapter one overview." });
    expect(chapterOne!.entries[1]).toMatchObject({ verse: 1, verses: [1], kind: "verse" });
    expect(chapterOne!.entries[2]).toMatchObject({ verse: 2, verses: [2, 3, 4], kind: "passage" });
    expect(chapterTwo!.chapter).toBe(2);
    expect(chapterTwo!.entries[0]).toMatchObject({ verse: 5, verses: [5], kind: "verse" });
  });

  it("reads the split BookCommentary, ChapterCommentary, and VerseCommentary tables", () => {
    const filePath = createModule("split.cmti", [
      "CREATE TABLE Details (Title TEXT, Abbreviation TEXT, Information TEXT, Version INT)",
      "INSERT INTO Details VALUES ('Split Commentary', 'split', '<p>info</p>', 1)",
      "CREATE TABLE BookCommentary (Book INT, Comments TEXT)",
      "INSERT INTO BookCommentary VALUES (1, '<p><b>Genesis</b> intro</p>')",
      "CREATE TABLE ChapterCommentary (Book INT, Chapter INT, Comments TEXT)",
      "INSERT INTO ChapterCommentary VALUES (1, 1, '<p>Chapter one</p>')",
      "CREATE TABLE VerseCommentary (Book INT, ChapterBegin INT, VerseBegin INT, ChapterEnd INT, VerseEnd INT, Comments TEXT)",
      "INSERT INTO VerseCommentary VALUES (1, 1, 2, 1, 2, '<p>Verse two <ref>Gen 1:2</ref></p>')",
    ]);

    const commentary = importEswordCommentary(filePath, "split");
    expect(commentary.title).toBe("Split Commentary");
    expect(commentary.bookIntroductions).toEqual([{ bookId: "GEN", text: "**Genesis** intro" }]);
    expect(commentary.chapters).toHaveLength(1);
    expect(commentary.chapters[0]!.entries.map((entry) => [entry.kind, entry.verse, entry.text])).toEqual([
      ["chapter", null, "Chapter one"],
      ["verse", 2, "Verse two Gen 1:2"],
    ]);
  });

  it("splits NET-style note rows into footnotes instead of commentary entries", () => {
    const filePath = createModule("notes.cmtx", [
      "CREATE TABLE Details (Title TEXT, Abbreviation TEXT)",
      "INSERT INTO Details VALUES ('NET notes', 'NET.')",
      "CREATE TABLE Commentary (Book INTEGER, ChapterBegin INTEGER, VerseBegin INTEGER, ChapterEnd INTEGER, VerseEnd INTEGER, Comments TEXT)",
      "INSERT INTO Commentary VALUES (1, 1, 1, 1, 1, '\\par\\par {\\cf6\\super 1} {\\b tn} Translator note.\\par\\par {\\b sn} Study note.\\par\\par {\\cf6\\super 2} {\\b map} Map note.')",
    ]);

    const commentary = importEswordCommentary(filePath, "net-notes");
    expect(commentary.chapters).toEqual([]);
    expect(commentary.footnotes?.translationId).toBe("NET");
    expect(commentary.footnotes?.footnotes.map((note) => [note.noteId, note.caller, note.reference?.verse])).toEqual([
      [1, "tn", 1],
      [2, "map", 1],
    ]);
    expect(commentary.footnotes?.footnotes[0]?.text).toContain("Translator note.");
    expect(commentary.footnotes?.footnotes[0]?.text).toContain("Study note.");
  });

  it("routes TSK-style commentary modules to reference notes", () => {
    const filePath = createModule("tske.cmti", [
      "CREATE TABLE Details (Title TEXT, Abbreviation TEXT)",
      "INSERT INTO Details VALUES ('The Treasury of Scripture Knowledge, Enhanced', 'TSKe')",
      "CREATE TABLE VerseCommentary (Book INT, ChapterBegin INT, VerseBegin INT, ChapterEnd INT, VerseEnd INT, Comments TEXT)",
      "INSERT INTO VerseCommentary VALUES (1, 1, 1, 1, 1, '<p><b>beginning:</b> <ref>Pro 8:22</ref></p>')",
      "INSERT INTO VerseCommentary VALUES (1, 1, 2, 1, 2, '<p><b>without:</b> <ref>Jer 4:23</ref></p>')",
    ]);

    const commentary = importEswordCommentary(filePath, "tske");
    expect(commentary.chapters).toEqual([]);
    expect(commentary.referenceNotes).toEqual([
      {
        bookId: "GEN",
        chapter: 1,
        verse: 1,
        endVerse: null,
        title: "The Treasury of Scripture Knowledge, Enhanced",
        text: "**beginning:** Pro 8:22",
      },
      {
        bookId: "GEN",
        chapter: 1,
        verse: 2,
        endVerse: null,
        title: "The Treasury of Scripture Knowledge, Enhanced",
        text: "**without:** Jer 4:23",
      },
    ]);
  });

  it("is selected by importCommentaryArchive for e-Sword files", () => {
    const filePath = createModule("tst.cmtx", [
      "CREATE TABLE Commentary (Book INTEGER, ChapterBegin INTEGER, VerseBegin INTEGER, ChapterEnd INTEGER, VerseEnd INTEGER, Comments TEXT)",
      "INSERT INTO Commentary VALUES (2, 1, 1, 1, 1, 'Exodus note.')",
    ]);
    const commentary = importCommentaryArchive(filePath, "exo");
    expect(commentary.id).toBe("exo");
    expect(commentary.chapters[0]).toMatchObject({ bookId: "EXO", chapter: 1 });
  });
});

describe("e-Sword source discovery", () => {
  it("finds modules in esword/, prefers the HTML variant, and classifies kinds", async () => {
    await mkdir(path.join(directory, "esword"));
    createModule("esword/tst.bbli", BIBLE_STATEMENTS);
    createModule("esword/tst.bblx", BIBLE_STATEMENTS);
    createModule("esword/tc.cmtx", [
      "CREATE TABLE Commentary (Book INTEGER, ChapterBegin INTEGER, VerseBegin INTEGER, ChapterEnd INTEGER, VerseEnd INTEGER, Comments TEXT)",
    ]);
    createModule("esword/headings.en", []);
    createModule("esword/captions.en", []);
    await writeFile(path.join(directory, "esword", "notes.txt"), "ignored");

    const sources = await discoverSources(directory, { includeHashesAndSizes: true });
    expect(sources.map((source) => [source.path, source.kind, source.id])).toEqual([
      ["esword/headings.en", "headings", "headings"],
      ["esword/tc.cmtx", "commentary", "tc"],
      ["esword/tst.bbli", "bible", "tst"],
    ]);
    const bible = sources.find((source) => source.id === "tst")!;
    expect(bible.sha256).toHaveLength(64);
    expect(bible.expandedBytes).toBe(bible.compressedBytes);
    expect(bible.releaseScope).toBe("unresolved");
  });
});
