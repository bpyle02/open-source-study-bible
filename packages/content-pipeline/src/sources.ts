import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { createGunzip } from "node:zlib";
import {
  ESWORD_BIBLE_EXTENSIONS,
  ESWORD_COMMENTARY_EXTENSIONS,
  ESWORD_CROSS_REFERENCE_EXTENSIONS,
  ESWORD_HEADINGS_EXTENSIONS,
  ESWORD_LEXICON_EXTENSIONS,
} from "./esword.js";

export type SourceKind =
  | "bible"
  | "commentary"
  | "sermon"
  | "cross-reference"
  | "footnote"
  | "headings"
  | "interlinear"
  | "book-introduction"
  | "lexicon"
  | "markup"
  | "user-content";

export type LicenseStatus =
  | "verified-public-domain"
  | "owner-confirmed-public-domain"
  | "attribution-required"
  | "permission-required"
  | "unresolved";

export type ReleaseScope = "public" | "local-only" | "unresolved" | "private";

export interface SourceRecord {
  readonly id: string;
  readonly kind: SourceKind;
  readonly path: string;
  readonly private: boolean;
  readonly compressedBytes: number;
  readonly expandedBytes: number | null;
  readonly sha256: string | null;
  readonly licenseStatus: LicenseStatus;
  readonly releaseScope: ReleaseScope;
  readonly provenance: string;
  readonly licenseUrl: string | null;
  readonly attribution: string | null;
}

// This list is the engineering release gate. A source is public only when it
// is explicitly present here; unknown IDs fail closed as unresolved.
const PUBLIC_ALLOWLIST = new Set([
  "bsb-1-2",
  "engwebp",
  "open-bible_cross_references",
  "tsk_cross_references",
  "calvin",
  "commentary-critical",
  "luther",
  // e-Sword commentaries (importable). License details come from module metadata
  // and public-domain status of the underlying works.
  "calvin-john-complete-commentary",
  "charles-spurgeon-s-commentary-and-expositions",
  "dickson",
  "early-church-fathers-commentary",
  "gill-s-exposition-of-the-entire-bible",
  "luther-s-commentary-on-selected-bible-passages",
  "matthew-henry-s-commentary-on-the-whole-bible",
  "matthew-pool-commentary",
]);

export function isReleaseAllowedSource(sourceId: string): boolean {
  return PUBLIC_ALLOWLIST.has(sourceId);
}

// Keep blocked/unclear e-Sword modules out of public bundles. Guzik is
// explicitly restricted; the .cmtx/.bblx BLOB_TEXT modules are not decodable yet.
const LOCAL_ONLY = new Set([
  "guzik",
  "net-translation-notes",
  "gill",
  "henry",
  "meyer",
  "sbc",
  "spurgeon",
  "tsk",
  "wesley",
]);

const LICENSE_STATUS: Readonly<Record<string, LicenseStatus>> = {
  bsb: "verified-public-domain",
  "bsb-1-2": "verified-public-domain",
  "bsb-interlinear": "verified-public-domain",
  "bsb-footnotes": "verified-public-domain",
  engwebp: "verified-public-domain",
  henry: "verified-public-domain",
  "open-bible_cross_references": "attribution-required",
  "tsk_cross_references": "owner-confirmed-public-domain",
  calvin: "owner-confirmed-public-domain",
  "commentary-critical": "owner-confirmed-public-domain",
  luther: "owner-confirmed-public-domain",
  guzik: "permission-required",
  "net-translation-notes": "permission-required",
  // e-Sword commentaries.
  "calvin-john-complete-commentary": "verified-public-domain",
  "charles-spurgeon-s-commentary-and-expositions": "verified-public-domain",
  dickson: "attribution-required",
  "early-church-fathers-commentary": "verified-public-domain",
  "gill-s-exposition-of-the-entire-bible": "verified-public-domain",
  "luther-s-commentary-on-selected-bible-passages": "verified-public-domain",
  "matthew-henry-s-commentary-on-the-whole-bible": "verified-public-domain",
  "matthew-pool-commentary": "verified-public-domain",
  gill: "verified-public-domain",
  meyer: "verified-public-domain",
  sbc: "verified-public-domain",
  spurgeon: "verified-public-domain",
  tsk: "verified-public-domain",
  wesley: "verified-public-domain",
};

const LICENSE_URL: Readonly<Record<string, string>> = {
  bsb: "https://berean.bible/",
  "bsb-1-2": "https://berean.bible/licensing.htm",
  "bsb-interlinear": "https://berean.bible/terms.htm",
  "bsb-footnotes": "https://berean.bible/",
  engwebp: "https://ebible.org/Scriptures/details.php?id=engwebp",
  henry: "https://creativecommons.org/publicdomain/mark/1.0/",
  "open-bible_cross_references": "https://www.openbible.info/labs/cross-references/",
  "calvin-john-complete-commentary": "https://www.ccel.org/",
  "charles-spurgeon-s-commentary-and-expositions": "https://www.sermonindex.net/commentary/spurgeon/",
  dickson: "https://www.roger-e-dickson.org/",
  "early-church-fathers-commentary": "https://www.sermonindex.net/commentary/ecf/",
  "gill-s-exposition-of-the-entire-bible": "https://www.sermonindex.net/commentary/gill/",
  "luther-s-commentary-on-selected-bible-passages": "https://www.sermonindex.net/commentary/luthercmt/",
  "matthew-henry-s-commentary-on-the-whole-bible": "https://www.sermonindex.net/commentary/matthewhenry/",
  "matthew-pool-commentary": "https://en.wikipedia.org/wiki/Matthew_Poole",
  gill: "https://creativecommons.org/publicdomain/mark/1.0/",
  meyer: "https://creativecommons.org/publicdomain/mark/1.0/",
  sbc: "https://creativecommons.org/publicdomain/mark/1.0/",
  spurgeon: "https://creativecommons.org/publicdomain/mark/1.0/",
  tsk: "https://creativecommons.org/publicdomain/mark/1.0/",
  wesley: "https://creativecommons.org/publicdomain/mark/1.0/",
};

const ATTRIBUTION: Readonly<Record<string, string>> = {
  bsb: "Berean Standard Bible; source: https://berean.bible/ (CC0).",
  "bsb-1-2": "The Holy Bible, Berean Standard Bible (BSB). Berean Bible text placed into the public domain as of April 30, 2023; see https://berean.bible/licensing.htm and https://berean.bible/terms.htm.",
  "bsb-interlinear": "Berean Bible interlinear data; source: https://berean.bible/terms.htm (public domain).",
  "bsb-footnotes": "Berean Standard Bible footnotes; source: https://berean.bible/ (CC0).",
  engwebp: "World English Bible; source: https://ebible.org/Scriptures/details.php?id=engwebp. The WEB name is a trademark; do not label altered text as WEB.",
  henry: "Matthew Henry, Commentary on the Whole Bible (1706-1721); public domain.",
  "open-bible_cross_references": "OpenBible.info cross-reference data; retain source attribution and a link to https://www.openbible.info/labs/cross-references/.",
  "tsk_cross_references": "Treasury of Scripture Knowledge; source archive confirmed public domain by the project owner.",
  calvin: "John Calvin commentary; source archive confirmed public domain by the project owner.",
  "commentary-critical": "Jamieson-Fausset-Brown commentary; source archive confirmed public domain by the project owner.",
  luther: "Martin Luther Galatians commentary; source archive confirmed public domain by the project owner.",
  "calvin-john-complete-commentary":
    "John Calvin, Commentary (public domain). e-Sword module text based on CCEL (https://www.ccel.org/); module metadata notes possible OCR/conversion errors.",
  "charles-spurgeon-s-commentary-and-expositions":
    "Charles Haddon Spurgeon, Commentary and Expositions (public domain). e-Sword module prepared by SermonIndex.net: https://www.sermonindex.net/commentary/spurgeon/.",
  dickson:
    "Roger E. Dickson, Dickson Teacher's Bible Commentary. Module metadata states: printing/distribution broadly released internationally, internet download and printing permitted, no written permission required; see https://www.roger-e-dickson.org/.",
  "early-church-fathers-commentary":
    "Early Church Fathers commentary compilation (public domain). e-Sword module prepared by SermonIndex.net: https://www.sermonindex.net/commentary/ecf/.",
  "gill-s-exposition-of-the-entire-bible":
    "John Gill, Exposition of the Entire Bible (1746-1763); public domain. e-Sword module prepared by SermonIndex.net: https://www.sermonindex.net/commentary/gill/.",
  "luther-s-commentary-on-selected-bible-passages":
    "Martin Luther, Commentary on Selected Bible Passages (public domain). e-Sword module prepared by SermonIndex.net: https://www.sermonindex.net/commentary/luthercmt/.",
  "matthew-henry-s-commentary-on-the-whole-bible":
    "Matthew Henry, Commentary on the Whole Bible (1706-1721); public domain. e-Sword module prepared by SermonIndex.net: https://www.sermonindex.net/commentary/matthewhenry/.",
  "matthew-pool-commentary":
    "Matthew Poole, English Annotations on the Holy Bible (1683-1685); public domain.",
  gill: "John Gill, Exposition of the Bible (1746-1763); public domain (per module metadata).",
  meyer: "F. B. Meyer, Through the Bible Day by Day (1914); public domain (per module metadata).",
  sbc: "The Sermon Bible Commentary, ed. W. Robertson Nicoll (1888-1893); public domain (per module metadata).",
  spurgeon: "C. H. Spurgeon, The Treasury of David (1869-1885); public domain (per module metadata).",
  tsk: "Treasury of Scriptural Knowledge (1834); public domain (per module metadata).",
  wesley: "John Wesley, Notes on the Bible (1755-1766); public domain (per module metadata).",
};

const PROVENANCE: Readonly<Record<string, string>> = {
  bsb: "HelloAO API (get_bible_translations.py)",
  "bsb-1-2": "e-Sword module (BSB_1-2.bbli, Berean Study Bible v1.2) per module metadata; Berean Bible licensing: https://berean.bible/licensing.htm.",
  "bsb-interlinear": "HelloAO API (get_bsb_interlinear.py)",
  "bsb-footnotes": "HelloAO-derived BSB footnote data",
  engwebp: "eBible.org",
  henry: "e-Sword module (henry.cmtx); public-domain text per module metadata, but module is currently not importable (encoded BLOB).",
  gill: "e-Sword module (gill.cmtx); public-domain text per module metadata, but module is currently not importable (encoded BLOB).",
  "commentary-critical": "HelloAO API (source URL in archive)",
  calvin: "StudyLight (eng/cal)",
  "treasury-of-david": "StudyLight (eng/tod)",
  "spurgeon-commentary": "StudyLight (eng/spe)",
  wesley: "e-Sword module (wesley.cmtx); public-domain text per module metadata, but module is currently not importable (encoded BLOB).",
  ryle: "StudyLight (eng/ryl) and/or CrossWire SWORD module siryle",
  poole: "CrossWire SWORD module sipoole",
  barnes: "CrossWire SWORD module sibarnes",
  "luther-selected-passages": "CrossWire SWORD module siluthercmt",
  "net-translation-notes": "CrossWire SWORD module sinetnotes",
  "spurgeon-sword": "CrossWire SWORD module sispurgeon",
  guzik: "e-Sword module (guzik.cmtx); module metadata restricts distribution to personal use with permission.",
  tsk: "e-Sword module (tsk.cmtx); public-domain text per module metadata, but module is currently not importable (encoded BLOB).",
  luther: "StudyLight (eng/mlg) and EPUB conversion (convert_luther_epub.py)",
  "spurgeon-sermons": "Converted from Spurgeon sermon JSON (convert_spurgeon_sermons.py)",
  "open-bible_cross_references": "OpenBible.info cross-reference data",
  "tsk_cross_references": "StudyLight (eng/tsk) and/or CrossWire SWORD module",
  "calvin-john-complete-commentary": "e-Sword module (calvin_john_complete_commentary.cmti), based on CCEL text per module metadata.",
  "charles-spurgeon-s-commentary-and-expositions": "e-Sword module (Charles Spurgeon&#39;s Commentary and Expositions.cmti), prepared by SermonIndex.net per module metadata.",
  dickson: "e-Sword module (dickson.cmti); distribution permission stated in module metadata, source https://www.roger-e-dickson.org/.",
  "early-church-fathers-commentary": "e-Sword module (Early Church Fathers Commentary.cmti), prepared by SermonIndex.net per module metadata.",
  "gill-s-exposition-of-the-entire-bible": "e-Sword module (Gill's Exposition of the Entire Bible.cmti), prepared by SermonIndex.net per module metadata; public domain.",
  "luther-s-commentary-on-selected-bible-passages": "e-Sword module (Luther's Commentary on Selected Bible Passages.cmti), prepared by SermonIndex.net per module metadata; public domain.",
  "matthew-henry-s-commentary-on-the-whole-bible": "e-Sword module (Matthew Henry's Commentary on the Whole Bible.cmti), prepared by SermonIndex.net per module metadata; public domain.",
  "matthew-pool-commentary": "e-Sword module (matthew_pool_commentary.cmti); Matthew Poole's English Annotations (public domain).",
  meyer: "e-Sword module (meyer.cmtx); public-domain text per module metadata, but module is currently not importable (encoded BLOB).",
  sbc: "e-Sword module (sbc.cmtx); public-domain text per module metadata, but module is currently not importable (encoded BLOB).",
  spurgeon: "e-Sword module (spurgeon.cmtx); public-domain text per module metadata, but module is currently not importable (encoded BLOB).",
  headings: "e-Sword shared section-heading database (headings.en); kept local-only.",
};

const ESWORD_DIRECTORY = "esword";

const ESWORD_EXTENSIONS: readonly string[] = [
  ...ESWORD_BIBLE_EXTENSIONS,
  ...ESWORD_COMMENTARY_EXTENSIONS,
  ...ESWORD_CROSS_REFERENCE_EXTENSIONS,
  ...ESWORD_LEXICON_EXTENSIONS,
  ...ESWORD_HEADINGS_EXTENSIONS,
];

function isEswordFile(relativePath: string): boolean {
  return ESWORD_EXTENSIONS.includes(path.extname(relativePath).toLowerCase());
}

function eswordKind(relativePath: string): SourceKind {
  const extension = path.extname(relativePath).toLowerCase();
  if (ESWORD_BIBLE_EXTENSIONS.includes(extension)) return "bible";
  if (ESWORD_COMMENTARY_EXTENSIONS.includes(extension)) return "commentary";
  if (ESWORD_CROSS_REFERENCE_EXTENSIONS.includes(extension)) return "cross-reference";
  if (ESWORD_HEADINGS_EXTENSIONS.includes(extension)) return "headings";
  return "lexicon";
}

function kindForPath(relativePath: string): SourceKind {
  const normalized = relativePath.toLowerCase();
  if (normalized.startsWith(`${ESWORD_DIRECTORY}/`)) return eswordKind(relativePath);
  if (normalized.startsWith("bibles/")) return "bible";
  if (normalized.startsWith("commentaries/")) return "commentary";
  if (normalized.startsWith("sermons/")) return "sermon";
  if (normalized.startsWith("cross-references/")) return "cross-reference";
  if (normalized.startsWith("footnotes/")) return "footnote";
  if (normalized.startsWith("interlinear/")) return "interlinear";
  if (normalized.startsWith("book-introductions/")) return "book-introduction";
  if (normalized.startsWith("markup/")) return "markup";
  return "user-content";
}

export function eswordModuleId(fileName: string): string {
  const stem = path.basename(fileName, path.extname(fileName)).toLowerCase().replace(/\+/g, "-plus");
  return stem.replace(/&#39;|&[a-z]+;/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function sourceIdForPath(relativePath: string): string {
  const base = path.basename(relativePath);
  if (isEswordFile(relativePath)) return eswordModuleId(relativePath);
  if (base.endsWith("_translation.json.gz")) {
    return base.replace("_translation.json.gz", "").toLowerCase();
  }
  const id = base.replace(/\.json\.gz$|\.gz$/, "").toLowerCase();
  // Keep stable semantic IDs independent of the legacy archive filename style.
  if (id === "bsb_interlinear") return "bsb-interlinear";
  if (id === "bsb_footnotes") return "bsb-footnotes";
  return id;
}

function isPrivatePath(relativePath: string): boolean {
  const base = path.basename(relativePath);
  return base.startsWith("user-") || relativePath.toLowerCase().startsWith("markup/");
}

async function sha256AndExpandedSize(filePath: string, relativePath: string): Promise<{
  sha256: string;
  expandedBytes: number;
}> {
  if (isEswordFile(relativePath)) {
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(filePath)) digest.update(chunk);
    return { sha256: digest.digest("hex"), expandedBytes: (await stat(filePath)).size };
  }

  const hash = createHash("sha256");
  let expandedBytes = 0;

  await new Promise<void>((resolve, reject) => {
    const input = createReadStream(filePath);
    const gunzip = createGunzip();
    input.on("data", (chunk) => {
      hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    gunzip.on("data", (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      expandedBytes += buffer.byteLength;
    });
    gunzip.on("end", () => resolve());
    gunzip.on("error", reject);
    input.on("error", reject);
    input.pipe(gunzip);
  });

  return { sha256: hash.digest("hex"), expandedBytes };
}

async function collectFiles(root: string, directory: string): Promise<string[]> {
  const absoluteDirectory = path.join(root, directory);
  let entries;
  try {
    entries = await readdir(absoluteDirectory, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith(".gz")) continue;
    files.push(path.join(directory, entry.name).split(path.sep).join(path.posix.sep));
  }
  return files.sort();
}

// e-Sword modules come in pairs: an RTF x-variant and an HTML i-variant of the
// same text. The i-variant is preferred so each module is imported once.
async function collectEswordFiles(root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(path.join(root, ESWORD_DIRECTORY), { withFileTypes: true });
  } catch {
    return [];
  }

  const names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  const familyKey = (name: string) => path.basename(name, path.extname(name)).toLowerCase().replace(/[^a-z0-9]/g, "");
  const htmlFamilies = new Set(
    names
      .filter((name) => [".bbli", ".cmti"].includes(path.extname(name).toLowerCase()))
      .map((name) => `${path.extname(name).toLowerCase()}:${familyKey(name)}`),
  );
  const files = names.filter((name) => {
    const extension = path.extname(name).toLowerCase();
    if (!ESWORD_EXTENSIONS.includes(extension)) return false;
    // .en is a broad extension; only e-Sword's headings database is content.
    if (extension === ".en" && !/^headings\b/i.test(name)) return false;
    const rtfPair = [".bblx", ".cmtx"].includes(extension);
    const htmlExtension = extension === ".bblx" ? ".bbli" : ".cmti";
    return !(rtfPair && htmlFamilies.has(`${htmlExtension}:${familyKey(name)}`));
  });
  return files.map((name) => `${ESWORD_DIRECTORY}/${name}`).sort();
}

export async function discoverSources(
  root: string,
  options: { includeHashesAndSizes?: boolean } = {},
): Promise<SourceRecord[]> {
  const directories = [
    "bibles",
    "commentaries",
    "sermons",
    "cross-references",
    "footnotes",
    "interlinear",
    "book-introductions",
    "markup",
  ];

  const relativePaths = [
    ...(await Promise.all(directories.map((directory) => collectFiles(root, directory)))).flat(),
    ...(await collectEswordFiles(root)),
  ];

  const records: SourceRecord[] = [];
  for (const relativePath of relativePaths) {
    const absolutePath = path.join(root, relativePath);
    const fileStat = await stat(absolutePath);
    const id = sourceIdForPath(relativePath);
    const privateFile = isPrivatePath(relativePath);

    let expandedBytes: number | null = null;
    let sha256: string | null = null;
    if (options.includeHashesAndSizes ?? true) {
      const measured = await sha256AndExpandedSize(absolutePath, relativePath);
      sha256 = measured.sha256;
      expandedBytes = measured.expandedBytes;
    }

    const licenseStatus = LICENSE_STATUS[id] ?? "unresolved";
    const releaseScope: ReleaseScope = privateFile
      ? "private"
      : PUBLIC_ALLOWLIST.has(id)
        ? "public"
        : LOCAL_ONLY.has(id)
          ? "local-only"
          : "unresolved";

    records.push({
      id,
      kind: kindForPath(relativePath),
      path: relativePath,
      private: privateFile,
      compressedBytes: fileStat.size,
      expandedBytes,
      sha256,
      licenseStatus,
      releaseScope,
      provenance: PROVENANCE[id] ?? "Not recorded",
      licenseUrl: LICENSE_URL[id] ?? null,
      attribution: ATTRIBUTION[id] ?? null,
    });
  }

  const seenIds = new Map<string, string>();
  for (const record of records) {
    const previous = seenIds.get(record.id);
    if (previous !== undefined) {
      throw new Error(`Source ID "${record.id}" is used by both ${previous} and ${record.path}.`);
    }
    seenIds.set(record.id, record.path);
  }

  return records.sort((a, b) => a.path.localeCompare(b.path));
}
