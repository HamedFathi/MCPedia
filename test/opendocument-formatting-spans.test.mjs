import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";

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

test("OpenDocument words split across formatting spans remain whole", async () => {
  const text = await extract(
    "sample.odt",
    await makeOdt('<text:p>Use Mc<text:span text:style-name="T1">Pedia</text:span>, please</text:p>'),
  );
  assert.equal(text, "Use McPedia, please");
});

async function makeOdt(body) {
  const zip = new JSZip();
  zip.file(
    "content.xml",
    `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text>${body}</office:text></office:body></office:document-content>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}
