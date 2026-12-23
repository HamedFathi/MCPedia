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

test("RTF font, color, generator and picture data stay out of the extracted body text", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi{\fonttbl{\f0\fnil Calibri;}}{\colortbl;\red0\green0\blue0;}{\*\generator Riched20;}\pard\f0 Body{\pict\pngblip 89504e470d0a1a0a}\par}`);
  assert.equal(text, "Body");
});

test("RTF field results and text boxes stay while their instructions and binary data are skipped", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1\ansi See {\field{\*\fldinst{HYPERLINK "http://x"}}{\fldrslt{docs}}}{\pict\bin3 }}{} shown{\shp{\*\shpinst{\sp{\sn a}{\sv 1}}{\shptxt boxed}}}\par}`);
  assert.deepEqual(text.split(/\s+/), ["See", "docs", "shown", "boxed"]);
});

test("RTF with unbalanced groups or truncated escapes still extracts without failing", async () => {
  assert.match(await extract("sample.rtf", String.raw`{\rtf1 one}}} two {\b three\'z \bin999999999999 x`), /^one\s+two\s+three/);
  assert.equal(await extract("sample.rtf", "{\\rtf1 end\\"), "end");
});

test("RTF equations and legacy text boxes stay in the extracted text", async () => {
  const text = await extract("sample.rtf", String.raw`{\rtf1 before {\mmath{\*\moMathPara{\*\moMath{\mr x=42}}}} after\par{\*\do\dobxpage{\dptxbx{\dptxbxtext boxed words\par}}}end}`);
  assert.match(text, /before\s+x=42\s+after/);
  assert.match(text, /^boxed words$/m);
});
