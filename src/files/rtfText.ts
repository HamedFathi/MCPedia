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

/** Extract the body text of an RTF document. Malformed input yields best-effort text and never throws. */
export function extractRtfText(rtf: Buffer): string {
  const source = rtf.toString("latin1");
  const token = /(\\\*\s*)?\\([a-z]+)(-?\d+)? ?|\\'([\da-f]{2})|\\([^])|([{}])|([^\\{}]+)/gi;
  const stack: Array<{ skipped: boolean; uc: number }> = [];
  let group = { skipped: false, uc: 1 };
  let out = "";
  // Characters still to drop: the ANSI fallback that follows a \uN escape.
  let fallback = 0;

  for (let match = token.exec(source); match; match = token.exec(source)) {
    const [, starred, word, param, hex, , brace, run] = match;

    if (brace === "{") {
      stack.push(group);
      group = { ...group };
    } else if (brace) {
      group = stack.pop() ?? group;
    }
    // Raw \bin data may contain braces, so step over it even in skipped groups.
    if (word === "bin") token.lastIndex += Math.max(0, Number(param ?? 0));
    if (group.skipped) continue;

    if (brace) {
      fallback = 0;
      out += " ";
    } else if (word === "u") {
      const code = Number(param ?? 0);
      // Values above 32767 are written as negatives; fromCharCode wraps them back.
      out += code > 0xffff && code <= 0x10ffff ? String.fromCodePoint(code) : String.fromCharCode(code);
      fallback = group.uc;
    } else if (run) {
      out += run.slice(fallback);
      fallback = Math.max(0, fallback - run.length);
    } else if (fallback > 0) {
      fallback--;
    } else if (word) {
      // \shpinst is the one starred destination that wraps body text (text boxes).
      if (SKIPPED_DESTINATIONS.has(word) || (starred && word !== "shpinst")) group.skipped = true;
      else if (word === "par" || word === "pard" || word === "line") out += "\n";
      else if (word === "uc") group.uc = Math.max(0, Number(param ?? 1));
      else if (word === "tab") out += "\t";
    } else if (hex) {
      out += String.fromCharCode(Number.parseInt(hex, 16));
    }
  }

  return out;
}
