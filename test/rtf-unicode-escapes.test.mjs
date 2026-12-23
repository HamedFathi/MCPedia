import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { extractDocumentText } from "../dist/files/documentText.js";

async function extract(name, data) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-document-text-"));
  try {
    const absPath = path.join(root, name);
    fs.writeFileSync(absPath, data);
    return await extractDocumentText({ absPath, relPath: name });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("RTF Unicode escapes extract as their characters without the ANSI fallback", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi\uc1 don\u8217?t \u1055?\u1088?\u1080?\u1074?\u1077?\u1090?\par}`);
  assert.equal(text, "don\u2019t \u041f\u0440\u0438\u0432\u0435\u0442");
});

test("RTF Unicode fallback counts follow their group and negative or surrogate values combine", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi {\uc0\u233 t} \u233?t {\uc2\u-10179\'81\'41\u-8704 ??} x {\uc3\u9731 a} bcd \u20013}`);
  assert.equal(text.replace(/\s+/g, " "), "\u00e9t \u00e9t \u{1f600} x \u2603 bcd \u4e2d");
});
