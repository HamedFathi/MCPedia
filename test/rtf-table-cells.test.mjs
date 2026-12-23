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

test("RTF table cells and page breaks keep neighboring words separate", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi\trowd\cellx100\cellx200\intbl Name\cell Age\cell\row\intbl Bob\cell 42\cell\row\pard one\page two\par}`);
  assert.deepEqual(text.split(/\s+/), ["Name", "Age", "Bob", "42", "one", "two"]);
});

test("RTF punctuation control words and escaped line ends extract as their characters", async () => {
  const text = await extract("sample.rtf", "{\\rtf1\\ansi \\ldblquote don\\rquote t\\rdblquote \\emdash 1\\endash 2 \\bullet  x\\\ny\\constructor z\\par}");
  assert.equal(text, "\u201cdon\u2019t\u201d\u20141\u20132 \u2022 x\nyz");
});
