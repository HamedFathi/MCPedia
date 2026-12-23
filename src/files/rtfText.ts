/** Destinations that hold metadata, binary data or duplicates of the body, not document text. */
const SKIPPED_DESTINATIONS = new Set([
  "fonttbl",
  "colortbl",
  "stylesheet",
  "info",
  "pict",
  "objdata",
  "fldinst",
  "xe",
  "tc",
  "sp",
  "shprslt",
]);

/** Kept destinations whose text is separate from the text around them. */
const SEPARATE_DESTINATIONS = /^(?:footnote|shptxt|dptxbxtext|(?:header|footer)[lrf]?)$/;

/** Starred destinations that wrap body text: text boxes (new and legacy) and equations. */
const KEPT_STARRED = /^(?:shpinst|do|moMath(?:Para)?)$/;

/** Control words that stand for text or end a line or cell. \pard is absent: it only resets formatting. */
const TEXT_WORDS = new Map([
  ["par", "\n"],
  ["line", "\n"],
  ["row", "\n"],
  ["nestrow", "\n"],
  ["sect", "\n"],
  ["page", "\n"],
  ["column", "\n"],
  ["cell", "\t"],
  ["nestcell", "\t"],
  ["tab", "\t"],
  ["emspace", " "],
  ["enspace", " "],
  ["qmspace", " "],
  ["lquote", "\u2018"],
  ["rquote", "\u2019"],
  ["ldblquote", "\u201c"],
  ["rdblquote", "\u201d"],
  ["endash", "\u2013"],
  ["emdash", "\u2014"],
  ["bullet", "\u2022"],
  ["zwnj", "\u200c"],
  ["zwj", "\u200d"],
]);

/** \ansicpg values, other than Windows 1250-1258, that TextDecoder supports under another name. */
const CODE_PAGES = new Map([
  [866, "ibm866"],
  [874, "windows-874"],
  [932, "shift_jis"],
  [936, "gbk"],
  [949, "euc-kr"],
  [950, "big5"],
  [10000, "macintosh"],
  [65001, "utf-8"],
]);

function codePageDecoder(codePage: number): TextDecoder {
  // shortcut: unlisted code pages (such as 437 and 850) decode as Windows-1252, add a table if they turn up.
  return new TextDecoder(
    codePage >= 1250 && codePage <= 1258 ? `windows-${codePage}` : (CODE_PAGES.get(codePage) ?? "windows-1252"),
  );
}

/** Extract the body text of an RTF document. Malformed input yields best-effort text and never throws. */
export function extractRtfText(rtf: Buffer): string {
  const source = rtf.toString("latin1");
  const token = /(\\\*\s*)?\\([a-z]+)(-?\d+)? ?|\\'([\da-f]{2})|\\([^])|([{}])|([^\\{}\r\n]+)/gi;
  const stack: Array<{ skipped: boolean; uc: number; end: string }> = [];
  let group = { skipped: false, uc: 1, end: "" };
  let out = "";
  // Characters still to drop: the ANSI fallback that follows a \uN escape.
  let fallback = 0;
  let decoder = codePageDecoder(1252);
  // Adjacent bytes are decoded together because double-byte characters span two of them.
  let bytes = "";
  const flush = (): void => {
    if (bytes) out += decoder.decode(Buffer.from(bytes, "latin1"));
    bytes = "";
  };

  for (let match = token.exec(source); match; match = token.exec(source)) {
    const [, starred, word, param, hex, symbol, brace, run] = match;

    if (word || brace) flush();
    if (brace === "{") {
      stack.push(group);
      group = { ...group, end: "" };
    } else if (brace) {
      out += group.end;
      group = stack.pop() ?? group;
    }
    // Raw \bin data may contain braces, so step over it even in skipped groups.
    if (word === "bin") token.lastIndex += Math.max(0, Number(param ?? 0));
    if (group.skipped) continue;

    if (brace) {
      fallback = 0;
    } else if (word === "u") {
      const code = Number(param ?? 0);
      // Values above 32767 are written as negatives; fromCharCode wraps them back.
      out += code > 0xffff && code <= 0x10ffff ? String.fromCodePoint(code) : String.fromCharCode(code);
      fallback = group.uc;
    } else if (run) {
      bytes += run.slice(fallback);
      fallback = Math.max(0, fallback - run.length);
    } else if (fallback > 0) {
      fallback--;
    } else if (word) {
      if (SKIPPED_DESTINATIONS.has(word) || (starred && !KEPT_STARRED.test(word))) group.skipped = true;
      else if (SEPARATE_DESTINATIONS.test(word)) out += group.end = "\n";
      else if (word === "uc") group.uc = Math.max(0, Number(param ?? 1));
      else if (word === "ansicpg") decoder = codePageDecoder(Number(param));
      else out += TEXT_WORDS.get(word) ?? "";
    } else if (hex) {
      bytes += String.fromCharCode(Number.parseInt(hex, 16));
    } else if (symbol === "\\" || symbol === "{" || symbol === "}") {
      bytes += symbol;
    } else if (symbol === "~") {
      bytes += " ";
    } else if (symbol === "_") {
      bytes += "-";
    } else if (symbol === "\n" || symbol === "\r") {
      // An escaped line end is another spelling of \par.
      bytes += "\n";
    }
  }

  flush();
  return out;
}
