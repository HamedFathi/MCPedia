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

test("RTF hexadecimal characters decode through the declared Windows code page", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi\ansicpg1252 don\'92t pay \'80\'35\par}`);
  assert.equal(text, "don\u2019t pay \u20ac5");
});

test("RTF bytes decode in single-byte and double-byte code pages with a Windows-1252 default", async () => {
  // The second Japanese character has the ASCII letter A as its trail byte.
  assert.equal(await extract("sample.rtf", String.raw`{\rtf1\ansi\ansicpg932 \'93\'fa\'83A\par}`), "\u65e5\u30a2");
  assert.equal(await extract("sample.rtf", String.raw`{\rtf1\ansi\ansicpg1251 \'cf\'f0\'e8\par}`), "\u041f\u0440\u0438");
  assert.equal(await extract("sample.rtf", Buffer.from("{\\rtf1\\ansi\\ansicpg437 caf\\'e9 \x93raw\x94}", "latin1")), "caf\u00e9 \u201craw\u201d");
});
