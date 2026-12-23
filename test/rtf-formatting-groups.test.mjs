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

test("RTF words split by formatting groups or source line wraps remain whole", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi The {\b Mc}{Pedia} serv
er\par}`);
  assert.equal(text, "The McPedia server");
});

test("RTF footnotes and headers stay separate from the words around them", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi{\header Title}Body{\footnote Note}next\par}`);
  assert.deepEqual(text.split(/\s+/), ["Title", "Body", "Note", "next"]);
});
