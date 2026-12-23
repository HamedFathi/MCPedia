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

test("xlsx text includes cells when the workbook uses a prefixed spreadsheet namespace", async () => {
  const text = await extractPackage("sheet.xlsx", {
    "xl/workbook.xml":
      `<x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ${RELS_NS}><x:sheets><x:sheet name="Report" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`,
    "xl/_rels/workbook.xml.rels":
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/sharedStrings.xml":
      `<x:sst xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:si><x:t>Revenue</x:t></x:si></x:sst>`,
    "xl/worksheets/sheet1.xml":
      `<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1"><x:v>42</x:v></x:c></x:row></x:sheetData></x:worksheet>`,
  });

  assert.equal(text, "Sheet: Report\nRevenue\t42");
});
