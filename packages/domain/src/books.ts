export interface Book {
  readonly id: string;
  readonly name: string;
  readonly order: number;
  readonly testament: "old" | "new";
}

// Canonical OSIS-style book IDs used by the source archives.
export const BOOKS: readonly Book[] = [
  { id: "GEN", name: "Genesis", order: 1, testament: "old" },
  { id: "EXO", name: "Exodus", order: 2, testament: "old" },
  { id: "LEV", name: "Leviticus", order: 3, testament: "old" },
  { id: "NUM", name: "Numbers", order: 4, testament: "old" },
  { id: "DEU", name: "Deuteronomy", order: 5, testament: "old" },
  { id: "JOS", name: "Joshua", order: 6, testament: "old" },
  { id: "JDG", name: "Judges", order: 7, testament: "old" },
  { id: "RUT", name: "Ruth", order: 8, testament: "old" },
  { id: "1SA", name: "1 Samuel", order: 9, testament: "old" },
  { id: "2SA", name: "2 Samuel", order: 10, testament: "old" },
  { id: "1KI", name: "1 Kings", order: 11, testament: "old" },
  { id: "2KI", name: "2 Kings", order: 12, testament: "old" },
  { id: "1CH", name: "1 Chronicles", order: 13, testament: "old" },
  { id: "2CH", name: "2 Chronicles", order: 14, testament: "old" },
  { id: "EZR", name: "Ezra", order: 15, testament: "old" },
  { id: "NEH", name: "Nehemiah", order: 16, testament: "old" },
  { id: "EST", name: "Esther", order: 17, testament: "old" },
  { id: "JOB", name: "Job", order: 18, testament: "old" },
  { id: "PSA", name: "Psalms", order: 19, testament: "old" },
  { id: "PRO", name: "Proverbs", order: 20, testament: "old" },
  { id: "ECC", name: "Ecclesiastes", order: 21, testament: "old" },
  { id: "SNG", name: "Song of Solomon", order: 22, testament: "old" },
  { id: "ISA", name: "Isaiah", order: 23, testament: "old" },
  { id: "JER", name: "Jeremiah", order: 24, testament: "old" },
  { id: "LAM", name: "Lamentations", order: 25, testament: "old" },
  { id: "EZK", name: "Ezekiel", order: 26, testament: "old" },
  { id: "DAN", name: "Daniel", order: 27, testament: "old" },
  { id: "HOS", name: "Hosea", order: 28, testament: "old" },
  { id: "JOL", name: "Joel", order: 29, testament: "old" },
  { id: "AMO", name: "Amos", order: 30, testament: "old" },
  { id: "OBA", name: "Obadiah", order: 31, testament: "old" },
  { id: "JON", name: "Jonah", order: 32, testament: "old" },
  { id: "MIC", name: "Micah", order: 33, testament: "old" },
  { id: "NAH", name: "Nahum", order: 34, testament: "old" },
  { id: "HAB", name: "Habakkuk", order: 35, testament: "old" },
  { id: "ZEP", name: "Zephaniah", order: 36, testament: "old" },
  { id: "HAG", name: "Haggai", order: 37, testament: "old" },
  { id: "ZEC", name: "Zechariah", order: 38, testament: "old" },
  { id: "MAL", name: "Malachi", order: 39, testament: "old" },
  { id: "MAT", name: "Matthew", order: 40, testament: "new" },
  { id: "MRK", name: "Mark", order: 41, testament: "new" },
  { id: "LUK", name: "Luke", order: 42, testament: "new" },
  { id: "JHN", name: "John", order: 43, testament: "new" },
  { id: "ACT", name: "Acts", order: 44, testament: "new" },
  { id: "ROM", name: "Romans", order: 45, testament: "new" },
  { id: "1CO", name: "1 Corinthians", order: 46, testament: "new" },
  { id: "2CO", name: "2 Corinthians", order: 47, testament: "new" },
  { id: "GAL", name: "Galatians", order: 48, testament: "new" },
  { id: "EPH", name: "Ephesians", order: 49, testament: "new" },
  { id: "PHP", name: "Philippians", order: 50, testament: "new" },
  { id: "COL", name: "Colossians", order: 51, testament: "new" },
  { id: "1TH", name: "1 Thessalonians", order: 52, testament: "new" },
  { id: "2TH", name: "2 Thessalonians", order: 53, testament: "new" },
  { id: "1TI", name: "1 Timothy", order: 54, testament: "new" },
  { id: "2TI", name: "2 Timothy", order: 55, testament: "new" },
  { id: "TIT", name: "Titus", order: 56, testament: "new" },
  { id: "PHM", name: "Philemon", order: 57, testament: "new" },
  { id: "HEB", name: "Hebrews", order: 58, testament: "new" },
  { id: "JAS", name: "James", order: 59, testament: "new" },
  { id: "1PE", name: "1 Peter", order: 60, testament: "new" },
  { id: "2PE", name: "2 Peter", order: 61, testament: "new" },
  { id: "1JN", name: "1 John", order: 62, testament: "new" },
  { id: "2JN", name: "2 John", order: 63, testament: "new" },
  { id: "3JN", name: "3 John", order: 64, testament: "new" },
  { id: "JUD", name: "Jude", order: 65, testament: "new" },
  { id: "REV", name: "Revelation", order: 66, testament: "new" },
] as const;

const BOOK_BY_ID = new Map(BOOKS.map((book) => [book.id, book]));
const BOOK_BY_NORMALIZED_NAME = new Map(
  BOOKS.map((book) => [normalizeBookName(book.name), book]),
);

export function normalizeBookName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function getBook(id: string): Book | undefined {
  return BOOK_BY_ID.get(id.toUpperCase());
}

export function findBookByName(value: string): Book | undefined {
  return BOOK_BY_NORMALIZED_NAME.get(normalizeBookName(value));
}

export const CROSS_REFERENCE_BOOK_ALIASES: Readonly<Record<string, string>> = {
  "1kgs": "1kings",
  "2kgs": "2kings",
  "jas": "james",
  "phil": "philippians",
  "phlm": "philemon",
};
