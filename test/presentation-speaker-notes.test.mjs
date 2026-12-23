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

test("pptx speaker notes carry the number of the slide they belong to", async () => {
  const text = await extractPackage("deck.pptx", {
    "ppt/presentation.xml":
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" ${RELS_NS}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>`,
    "ppt/_rels/presentation.xml.rels":
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>`,
    "ppt/slides/slide1.xml":
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:txBody><a:p><a:r><a:t>Opening</a:t></a:r></a:p></p:txBody></p:sld>`,
    "ppt/slides/slide2.xml":
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:txBody><a:p><a:r><a:t>Pricing</a:t></a:r></a:p></p:txBody></p:sld>`,
    "ppt/slides/_rels/slide2.xml.rels":
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`,
    "ppt/notesSlides/notesSlide1.xml":
      `<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:txBody><a:p><a:r><a:t>Mention the discount</a:t></a:r></a:p></p:txBody></p:notes>`,
  });

  assert.match(text, /Speaker notes 2\s+Mention the discount/);
});

test("pptx speaker notes follow slide order and notes without a slide are kept unnumbered", async () => {
  const body = (text) =>
    `<p:txBody xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody>`;
  const notesRel = (target) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="${target}"/></Relationships>`;
  const text = await extractPackage("deck.pptx", {
    "ppt/slides/slide1.xml": body("First"),
    "ppt/slides/_rels/slide1.xml.rels": notesRel("/ppt/notesSlides/notesSlide3.xml"),
    "ppt/slides/slide2.xml": body("Second"),
    "ppt/slides/_rels/slide2.xml.rels": notesRel("../notesSlides/notesSlide2.xml"),
    "ppt/notesSlides/notesSlide1.xml": body("Orphan"),
    "ppt/notesSlides/notesSlide2.xml": body("About second"),
    "ppt/notesSlides/notesSlide3.xml": body("About first"),
  });

  assert.match(text, /Speaker notes 1\s+About first\s+Speaker notes 2\s+About second\s+Speaker notes\s+Orphan$/);
});
