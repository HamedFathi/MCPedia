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
  const stack: Array<{ skipped: boolean }> = [];
  let group = { skipped: false };
  let out = "";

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
      out += " ";
    } else if (word) {
      // \shpinst is the one starred destination that wraps body text (text boxes).
      if (SKIPPED_DESTINATIONS.has(word) || (starred && word !== "shpinst")) group.skipped = true;
      else if (word === "par" || word === "pard" || word === "line") out += "\n";
      else if (word === "tab") out += "\t";
    } else if (hex) {
      out += String.fromCharCode(Number.parseInt(hex, 16));
    } else if (run) {
      out += run;
    }
  }

  return out;
}
