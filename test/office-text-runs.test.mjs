import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";

import { extractDocumentText } from "../dist/files/documentText.js";

async function extractPackage(name, parts) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-office-"));
  try {
    const zip = new JSZip();
    for (const [partName, xml] of Object.entries(parts)) zip.file(partName, xml);
    const absPath = path.join(root, name);
    fs.writeFileSync(absPath, await zip.generateAsync({ type: "nodebuffer" }));
    return await extractDocumentText({ absPath, relPath: name });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("office text keeps a word whole when formatting splits it into runs", async () => {
  const text = await extractPackage("deck.pptx", {
    "ppt/slides/slide1.xml":
      `<p:sld><p:txBody><a:p><a:r><a:t>Quar</a:t></a:r><a:r><a:t>terly</a:t></a:r><a:r><a:t> report</a:t></a:r></a:p></p:txBody></p:sld>`,
  });

  assert.match(text, /Quarterly report/);
});
