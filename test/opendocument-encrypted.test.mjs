import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHash } from "node:crypto";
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

test("password-protected OpenDocument files do not yield ciphertext as text", async () => {
  const ciphertext = Buffer.concat(
    Array.from({ length: 16 }, (_, index) => createHash("sha256").update(`block ${index}`).digest()),
  );
  const zip = new JSZip();
  zip.file("mimetype", "application/vnd.oasis.opendocument.text");
  zip.file(
    "META-INF/manifest.xml",
    `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml" manifest:size="900"><manifest:encryption-data manifest:checksum-type="SHA1/1K" manifest:checksum="AAAA"/></manifest:file-entry></manifest:manifest>`,
  );
  zip.file("content.xml", ciphertext);
  const data = await zip.generateAsync({ type: "nodebuffer" });

  // Either a rejection (reported as a warning by the chunker) or no text is acceptable.
  const text = await extract("sample.odt", data).catch(() => "");
  assert.equal(text, "");
});
