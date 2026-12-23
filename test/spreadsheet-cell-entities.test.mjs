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

test("xlsx text keeps a literal entity shown in a formula result cell", async () => {
  const text = await extractPackage("sheet.xlsx", {
    "xl/workbook.xml":
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${RELS_NS}><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/sharedStrings.xml":
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"></sst>`,
    "xl/worksheets/sheet1.xml":
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="str"><f>B1</f><v>Escape as &amp;lt;br&amp;gt;</v></c></row></sheetData></worksheet>`,
  });

  assert.equal(text, "Sheet: Report\nEscape as &lt;br&gt;");
});

test("xlsx text keeps a literal entity shown in a sheet name", async () => {
  const text = await extractPackage("sheet.xlsx", {
    "xl/workbook.xml": `<workbook ${RELS_NS}><sheets><sheet name="A &amp;lt; B" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData></worksheet>`,
  });

  assert.equal(text, "Sheet: A &lt; B\n42");
});
