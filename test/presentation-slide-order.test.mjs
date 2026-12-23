import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";

import { extractDocumentText } from "../dist/files/documentText.js";

const RELS_NS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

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

test("pptx slides are numbered in presentation order when part names are in another order", async () => {
  const text = await extractPackage("deck.pptx", {
    "ppt/presentation.xml":
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ${RELS_NS}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels":
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>`,
    "ppt/slides/slide1.xml":
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:txBody><a:p><a:r><a:t>Closing</a:t></a:r></a:p></p:txBody></p:sld>`,
    "ppt/slides/slide2.xml":
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:txBody><a:p><a:r><a:t>Opening</a:t></a:r></a:p></p:txBody></p:sld>`,
  });

  assert.match(text, /Slide 1\s+Opening\s+Slide 2\s+Closing/);
});

test("pptx slides missing from the presentation's slide list are extracted after the listed ones", async () => {
  const slide = (text) =>
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sld>`;
  const text = await extractPackage("deck.pptx", {
    "ppt/presentation.xml":
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ${RELS_NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId9"/></p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels":
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="/ppt/slides/slide2.xml"/></Relationships>`,
    "ppt/slides/slide1.xml": slide("Unlisted"),
    "ppt/slides/slide2.xml": slide("Listed"),
  });

  assert.match(text, /^Slide 1\s+Listed\s+Slide 2\s+Unlisted$/);
});
