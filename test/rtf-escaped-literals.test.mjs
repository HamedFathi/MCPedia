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

test("RTF escaped braces and backslashes remain in the extracted text", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi config \{ root: C:\\temp\\reports \} done\par}`);
  assert.equal(text, String.raw`config { root: C:\temp\reports } done`);
});

test("RTF nonbreaking spaces and hyphens separate words while optional hyphens disappear", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi 10\~km e\_mail docu\-ment\par}`);
  assert.equal(text, "10 km e-mail document");
});
