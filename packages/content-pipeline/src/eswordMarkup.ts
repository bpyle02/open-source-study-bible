export type MarkupToken =
  | {
      readonly type: "text";
      readonly text: string;
      readonly bold: boolean;
      readonly italic: boolean;
      readonly red: boolean;
    }
  | { readonly type: "break" }
  | { readonly type: "paragraph" }
  | { readonly type: "heading"; readonly text: string }
  | { readonly type: "footnote"; readonly text: string }
  | { readonly type: "note"; readonly text: string };

// Parses the text stored in e-Sword modules. Both the RTF-based (.bblx, .cmtx)
// and HTML-based (.bbli, .cmti) variants are accepted, as well as the e-Sword
// inline codes (<FB>, <FI>, <FR>, <TS>, <RF>, <CM>, <BR>) and their lowercase
// HTML equivalents. Unknown tags are dropped.
export function parseEswordMarkup(raw: string): MarkupToken[] {
  const source = looksLikeRtf(raw) ? rtfToMarkup(raw) : raw;
  const tokens: MarkupToken[] = [];
  let bold = false;
  let italic = false;
  let red = false;
  let capture: { readonly type: "heading" | "footnote" | "note"; text: string } | null = null;

  const pushText = (value: string) => {
    const text = value.replace(/[\r\n\t]+/g, " ");
    if (text === "") return;
    if (capture) capture.text += text;
    else tokens.push({ type: "text", text, bold, italic, red });
  };
  const endCapture = () => {
    if (!capture) return;
    const text = capture.text.replace(/\s+/g, " ").trim();
    if (text !== "") tokens.push({ type: capture.type, text });
    capture = null;
  };

  const tagPattern = /<([^<>]*)>/g;
  let index = 0;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(source)) !== null) {
    pushText(decodeEntities(source.slice(index, match.index)));
    index = tagPattern.lastIndex;
    const tag = match[1]!.trim();

    switch (tag) {
      case "FB": bold = true; continue;
      case "Fb": bold = false; continue;
      case "FI": italic = true; continue;
      case "Fi": italic = false; continue;
      case "FR": red = true; continue;
      case "Fr": red = false; continue;
      case "TS": capture = { type: "heading", text: "" }; continue;
      case "Ts": endCapture(); continue;
      case "RF": capture = { type: "footnote", text: "" }; continue;
      case "Rf": endCapture(); continue;
      case "NOTE": capture = { type: "note", text: "" }; continue;
      case "/NOTE": endCapture(); continue;
      case "CM": tokens.push({ type: "paragraph" }); continue;
      case "BR": tokens.push({ type: "break" }); continue;
      default: break;
    }

    const closing = tag.startsWith("/");
    const name = tag.replace(/^\//, "").split(/[\s/]/)[0]!.toLowerCase();
    if (name === "b" || name === "strong") bold = !closing;
    else if (name === "i" || name === "em") italic = !closing;
    else if (name === "red") red = !closing;
    else if (name === "gra") italic = !closing;
    else if (name === "br") tokens.push({ type: "break" });
    else if (name === "p" && !closing) tokens.push({ type: "paragraph" });
    else if (name === "font" || name === "span") {
      if (closing) red = false;
      else if (/(#ff0000|#f00\b|\bred\b)/i.test(tag)) red = true;
    }
  }
  pushText(decodeEntities(source.slice(index)));
  endCapture();
  return tokens;
}

// Converts markup to Markdown for commentary text, which the client renders.
export function markupToMarkdown(raw: string): string {
  let output = "";
  for (const token of parseEswordMarkup(raw)) {
    if (token.type === "text") {
      let text = token.text;
      if (token.italic) text = wrapInline(text, "*");
      if (token.bold) text = wrapInline(text, "**");
      output += text;
    } else if (token.type === "break") {
      output += "\n";
    } else if (token.type === "paragraph") {
      output += "\n\n";
    } else if (token.type === "heading") {
      output += `\n\n**${token.text}**\n\n`;
    } else if (token.type === "note") {
      output += `[${token.text}] `;
    }
  }
  return output.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function wrapInline(text: string, marker: string): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!match || match[2] === "") return text;
  return `${match[1]}${marker}${match[2]}${marker}${match[3]}`;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  nbsp: " ",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  sbquo: "‚",
  bdquo: "„",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  reg: "®",
  deg: "°",
  frac12: "½",
  eacute: "é",
  egrave: "è",
  aacute: "á",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  auml: "ä",
  ouml: "ö",
  uuml: "ü",
  szlig: "ß",
  // Greek letters and common typographic entities used by lexicon modules.
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ",
  eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ",
  nu: "ν", xi: "ξ", omicron: "ο", pi: "π", rho: "ρ", sigma: "σ",
  sigmaf: "ς", tau: "τ", upsilon: "υ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  thetasym: "ϑ", upsih: "ϒ", piv: "ϖ",
  thinsp: " ", ensp: " ", emsp: " ", middot: "·", bull: "•",
  prime: "′", times: "×", divide: "÷", plusmn: "±",
  frac14: "¼", frac34: "¾", sup1: "¹", sup2: "²", sup3: "³",
  laquo: "«", raquo: "»", iexcl: "¡", iquest: "¿", dagger: "†",
  sect: "§", para: "¶", micro: "µ", euro: "€", pound: "£", yen: "¥", cent: "¢",
  trade: "™", permil: "‰", oline: "‾", frasl: "⁄",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    }
    if (body.startsWith("#")) return String.fromCodePoint(Number(body.slice(1)));
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

function escapeLiteral(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// RTF modules do not always store the `{\rtf1 ...}` header: some rows are bare
// fragments such as `\par {\b text}` or `{\info ...}\paperw...`. Treat text as
// RTF when it starts with an RTF control sequence or has several RTF controls
// before any HTML tag. Ordinary prose never matches this.
function looksLikeRtf(raw: string): boolean {
  const source = raw.trimStart();
  if (source.startsWith("{\\rtf")) return true;
  if (source.startsWith("<")) return false;
  if (/^\{?\\[a-z]+/i.test(source) || /\{\\[a-z]/i.test(source)) return true;
  const head = source.slice(0, 500);
  const controls = head.match(/\\(?:par|line|tab|pard|plain|b|i|u|cf|fs|super|sub|info|paperw|paperh|margl|margt)\b/g);
  return (controls?.length ?? 0) >= 2;
}

// e-Sword RTF uses single-byte Windows code pages; map the Windows-1252 range
// so escaped punctuation is not turned into control characters.
const WINDOWS_1252: Readonly<Record<number, string>> = {
  0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…", 0x86: "†", 0x87: "‡",
  0x88: "ˆ", 0x89: "‰", 0x8a: "Š", 0x8b: "‹", 0x8c: "Œ", 0x8e: "Ž", 0x91: "‘",
  0x92: "’", 0x93: "“", 0x94: "”", 0x95: "•", 0x96: "–", 0x97: "—", 0x98: "˜",
  0x99: "™", 0x9a: "š", 0x9b: "›", 0x9c: "œ", 0x9e: "ž", 0x9f: "Ÿ",
};

function escapedRtfCharacter(hex: string): string {
  const code = Number.parseInt(hex, 16);
  return WINDOWS_1252[code] ?? String.fromCharCode(code);
}

const SKIPPED_RTF_GROUPS = ["fonttbl", "stylesheet", "info", "pict", "colortbl"] as const;

// Reduces RTF to the same inline codes used by e-Sword markup. Only the control
// words that carry text formatting are kept: paragraphs, line breaks, bold,
// italic, and red text (from the colour table).
function rtfToMarkup(rtf: string): string {
  const colorTable = /\\colortbl([^}]*)\}/.exec(rtf)?.[1] ?? "";
  const red = colorTable.split(";").map((entry) => {
    const r = Number(/\\red(\d+)/.exec(entry)?.[1] ?? 0);
    const g = Number(/\\green(\d+)/.exec(entry)?.[1] ?? 0);
    const b = Number(/\\blue(\d+)/.exec(entry)?.[1] ?? 0);
    return r >= 180 && g < 90 && b < 90;
  });
  const isRedIndex = (index: number | null) => index !== null && red[index] === true;

  const body = stripRtfGroups(rtf, SKIPPED_RTF_GROUPS);
  let output = "";
  let i = 0;
  let bold = false;
  let italic = false;
  let redText = false;
  let note = false;
  let heading = false;
  const stack: {
    readonly bold: boolean;
    readonly italic: boolean;
    readonly red: boolean;
    readonly note: boolean;
    readonly heading: boolean;
  }[] = [];
  const setFormat = (next: { bold?: boolean; italic?: boolean; red?: boolean; note?: boolean; heading?: boolean }) => {
    const nextBold = next.bold ?? bold;
    const nextItalic = next.italic ?? italic;
    const nextRed = next.red ?? redText;
    const nextNote = next.note ?? note;
    const nextHeading = next.heading ?? heading;
    if (nextBold !== bold) output += nextBold ? "<FB>" : "<Fb>";
    if (nextItalic !== italic) output += nextItalic ? "<FI>" : "<Fi>";
    if (nextRed !== redText) output += nextRed ? "<FR>" : "<Fr>";
    if (nextNote !== note) output += nextNote ? "<NOTE>" : "</NOTE>";
    if (nextHeading !== heading) output += nextHeading ? "<TS>" : "<Ts>";
    bold = nextBold;
    italic = nextItalic;
    redText = nextRed;
    note = nextNote;
    heading = nextHeading;
  };
  while (i < body.length) {
    const character = body[i]!;
    if (character === "{") {
      stack.push({ bold, italic, red: redText, note, heading });
      i += 1;
      continue;
    }
    if (character === "}") {
      const previous = stack.pop();
      if (previous) setFormat(previous);
      i += 1;
      continue;
    }
    if (character === "\\") {
      const next = body[i + 1];
      if (next === "'") {
        output += escapeLiteral(escapedRtfCharacter(body.slice(i + 2, i + 4)));
        i += 4;
        continue;
      }
      if (next === "\\" || next === "{" || next === "}") {
        output += escapeLiteral(next);
        i += 2;
        continue;
      }
      if (next === "~") {
        output += " ";
        i += 2;
        continue;
      }
      if (next === "\r" || next === "\n") {
        output += " ";
        i += 2;
        continue;
      }
      const word = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(body.slice(i));
      if (!word) {
        i += 2;
        continue;
      }
      i += word[0].length;
      const name = word[1]!;
      const parameter = word[2] === undefined ? null : Number(word[2]);
      if (name === "par") output += "<CM>";
      else if (name === "line") output += "<BR>";
      else if (name === "b") setFormat({ bold: parameter !== 0 });
      else if (name === "i") setFormat({ italic: parameter !== 0 });
      // e-Sword reserves colour 10 for section headings in its RTF modules.
      else if (name === "cf") setFormat({ red: isRedIndex(parameter), heading: parameter === 10 });
      else if (name === "plain") setFormat({ bold: false, italic: false, red: false, heading: false });
      else if (name === "super") setFormat({ note: true });
      else if (name === "nosupersub" || name === "sub") setFormat({ note: false });
      else if (name === "tab") output += " ";
      else if (name === "emdash") output += "—";
      else if (name === "endash") output += "–";
      else if (name === "lquote") output += "‘";
      else if (name === "rquote") output += "’";
      else if (name === "ldblquote") output += "“";
      else if (name === "rdblquote") output += "”";
      else if (name === "bullet") output += "•";
      else if (name === "u" && parameter !== null) {
        output += escapeLiteral(String.fromCodePoint(parameter < 0 ? parameter + 65536 : parameter));
        if (body[i] === "?") i += 1;
      }
      continue;
    }
    if (character === "\r" || character === "\n") {
      i += 1;
      continue;
    }
    output += escapeLiteral(character);
    i += 1;
  }
  return output;
}

function stripRtfGroups(input: string, names: readonly string[]): string {
  let output = "";
  let i = 0;
  while (i < input.length) {
    if (input[i] === "{" && isSkippedRtfGroup(input, i, names)) {
      i = matchingBrace(input, i) + 1;
      continue;
    }
    output += input[i];
    i += 1;
  }
  return output;
}

function isSkippedRtfGroup(input: string, start: number, names: readonly string[]): boolean {
  const head = input.slice(start + 1, start + 40);
  if (head.startsWith("\\*")) return true;
  const word = /^\\([a-zA-Z]+)/.exec(head);
  return word !== null && names.includes(word[1]!.toLowerCase());
}

function matchingBrace(input: string, start: number): number {
  let depth = 0;
  for (let i = start; i < input.length; i += 1) {
    const character = input[i];
    if (character === "\\") {
      i += 1;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return input.length - 1;
}
