import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";

import { Chunker } from "../dist/chunking/chunker.js";
import { configSchema, filesSchema } from "../dist/config/schema.js";
import { extractDocumentText } from "../dist/files/documentText.js";
import { discoverFiles } from "../dist/files/walker.js";

async function writeFixtureDocuments(root) {
  fs.writeFileSync(path.join(root, "sample.pdf"), makePdf("Hello PDF world"));
  fs.writeFileSync(path.join(root, "sample.rtf"), "{\\rtf1 Hello RTF world\\par Second line}", "utf8");

  const docxZip = new JSZip();
  docxZip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  docxZip.folder("_rels")?.file(
    ".rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  docxZip.folder("word")?.file(
    "document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello DOCX world</w:t></w:r></w:p></w:body></w:document>`,
  );
  fs.writeFileSync(path.join(root, "sample.docx"), await docxZip.generateAsync({ type: "nodebuffer" }));

  const pptxZip = new JSZip();
  pptxZip.folder("ppt")?.folder("slides")?.file(
    "slide1.xml",
    `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><a:p><a:r><a:t>Hello PPTX world</a:t></a:r></a:p></p:spTree></p:cSld></p:sld>`,
  );
  fs.writeFileSync(path.join(root, "sample.pptx"), await pptxZip.generateAsync({ type: "nodebuffer" }));

  const xlsxZip = new JSZip();
  xlsxZip.folder("xl")?.file(
    "workbook.xml",
    `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  xlsxZip.folder("xl")?.folder("_rels")?.file(
    "workbook.xml.rels",
    `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
  );
  xlsxZip.folder("xl")?.file("sharedStrings.xml", `<sst><si><t>Hello XLSX world</t></si></sst>`);
  xlsxZip.folder("xl")?.folder("worksheets")?.file(
    "sheet1.xml",
    `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>`,
  );
  fs.writeFileSync(path.join(root, "sample.xlsx"), await xlsxZip.generateAsync({ type: "nodebuffer" }));
}

test("document extractors return indexable text from PDF and Office files", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-documents-"));
  try {
    await writeFixtureDocuments(root);

    const expectations = new Map([
      ["sample.pdf", /Hello PDF world/],
      ["sample.docx", /Hello DOCX world/],
      ["sample.pptx", /Hello PPTX world/],
      ["sample.xlsx", /Hello XLSX world\s+42/],
      ["sample.rtf", /Hello RTF world\s+Second line/],
    ]);

    for (const [name, expected] of expectations) {
      const text = await extractDocumentText({ absPath: path.join(root, name), relPath: name });
      assert.match(text, expected, `expected extracted text from ${name}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("file discovery keeps supported document binaries and chunker indexes extracted document text", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-document-discovery-"));
  try {
    await writeFixtureDocuments(root);
    fs.writeFileSync(path.join(root, "image.bin"), Buffer.from([0, 1, 2, 3, 4]));

    const files = await discoverFiles(root, filesSchema.parse({ respectGitignore: false }));
    const names = files.map((file) => file.relPath).sort();

    for (const expected of ["sample.pdf", "sample.docx", "sample.pptx", "sample.xlsx", "sample.rtf"]) {
      assert.ok(names.includes(expected), `expected discovery to include ${expected}`);
    }
    assert.ok(!names.includes("image.bin"), "expected unrelated binary file to stay excluded");

    const allowedCodeOnly = await discoverFiles(
      root,
      filesSchema.parse({ respectGitignore: false, extensions: [".ts"], maxFileSizeBytes: 10 }),
    );
    const allowedCodeOnlyNames = allowedCodeOnly.map((file) => file.relPath).sort();
    assert.ok(
      allowedCodeOnlyNames.includes("sample.pptx"),
      "expected PowerPoint files to be discovered even when an existing code allow-list is configured",
    );
    assert.ok(
      allowedCodeOnlyNames.includes("sample.pdf"),
      "expected documentMaxFileSizeBytes to allow documents larger than the code maxFileSizeBytes",
    );

    const config = configSchema.parse({ chunking: { chunkSize: 64, chunkOverlap: 8 } });
    const chunker = new Chunker(config.chunking);
    try {
      for (const [name, language, expectedText] of [
        ["sample.docx", "docx", /Hello DOCX world/],
        ["sample.pptx", "pptx", /Hello PPTX world/],
      ]) {
        const file = files.find((candidate) => candidate.relPath === name);
        assert.ok(file);
        const result = await chunker.chunkFile(file);
        assert.equal(result?.language, language);
        assert.equal(result?.strategy, "document");
        assert.match(result?.chunks.map((chunk) => chunk.text).join("\n") ?? "", expectedText);
      }
    } finally {
      chunker.dispose();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makePdf(text) {
  const stream = `BT /F1 24 Tf 100 700 Td (${escapePdfString(text)}) Tj ET`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream\nendobj\n`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += object;
  }

  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return pdf;
}

function escapePdfString(value) {
  return value.replace(/[\\()]/g, "\\$&");
}
