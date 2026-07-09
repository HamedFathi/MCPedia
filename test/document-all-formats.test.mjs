import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";

import { Chunker } from "../dist/chunking/chunker.js";
import { configSchema, filesSchema } from "../dist/config/schema.js";
import {
  documentLanguageForExtension,
  extractDocumentText,
  isSupportedDocumentExtension,
} from "../dist/files/documentText.js";
import { discoverFiles } from "../dist/files/walker.js";

const ALL_DOCUMENT_FORMATS = [
  ".pdf",
  ".docx",
  ".docm",
  ".dotx",
  ".dotm",
  ".pptx",
  ".pptm",
  ".ppsx",
  ".ppsm",
  ".potx",
  ".potm",
  ".xlsx",
  ".xlsm",
  ".xltx",
  ".xltm",
  ".odt",
  ".ott",
  ".ods",
  ".ots",
  ".odp",
  ".otp",
  ".rtf",
];

test("all advertised PDF, Office, OpenDocument, and RTF formats are discovered, extracted, and chunked", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-all-document-formats-"));
  try {
    await writeAllFormatFixtures(root);

    const files = await discoverFiles(
      root,
      filesSchema.parse({
        respectGitignore: false,
        extensions: [".ts"],
        maxFileSizeBytes: 10,
      }),
    );
    const discoveredNames = new Set(files.map((file) => file.relPath));

    const chunker = new Chunker(configSchema.parse({ chunking: { chunkSize: 128, chunkOverlap: 16 } }).chunking);
    try {
      for (const ext of ALL_DOCUMENT_FORMATS) {
        const fileName = `sample${ext}`;
        const expectedText = `MCPedia ${ext} text`;

        assert.equal(isSupportedDocumentExtension(ext), true, `${ext} should be a supported document extension`);
        assert.ok(
          discoveredNames.has(fileName),
          `${ext} should be discovered even when a code-only extension allow-list is configured`,
        );

        const extractedText = await extractDocumentText({
          absPath: path.join(root, fileName),
          relPath: fileName,
          ext,
        });
        assert.match(extractedText, new RegExp(escapeRegExp(expectedText)), `${ext} should extract text`);

        const discoveredFile = files.find((candidate) => candidate.relPath === fileName);
        assert.ok(discoveredFile, `${ext} should have a discovered file record`);
        const result = await chunker.chunkFile(discoveredFile);
        assert.equal(result?.strategy, "document", `${ext} should use document chunking strategy`);
        assert.equal(result?.language, documentLanguageForExtension(ext), `${ext} should report the expected language`);
        assert.match(
          result?.chunks.map((chunk) => chunk.text).join("\n") ?? "",
          new RegExp(escapeRegExp(expectedText)),
          `${ext} should chunk extracted text`,
        );
      }
    } finally {
      chunker.dispose();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

async function writeAllFormatFixtures(root) {
  fs.writeFileSync(path.join(root, "sample.pdf"), makePdf("MCPedia .pdf text"));
  fs.writeFileSync(path.join(root, "sample.rtf"), "{\\rtf1 MCPedia .rtf text\\par second line}", "utf8");

  for (const ext of [".docx", ".docm", ".dotx", ".dotm"]) {
    fs.writeFileSync(path.join(root, `sample${ext}`), await makeDocx(`MCPedia ${ext} text`));
  }

  for (const ext of [".pptx", ".pptm", ".ppsx", ".ppsm", ".potx", ".potm"]) {
    fs.writeFileSync(path.join(root, `sample${ext}`), await makePptx(`MCPedia ${ext} text`));
  }

  for (const ext of [".xlsx", ".xlsm", ".xltx", ".xltm"]) {
    fs.writeFileSync(path.join(root, `sample${ext}`), await makeXlsx(`MCPedia ${ext} text`));
  }

  for (const ext of [".odt", ".ott", ".ods", ".ots", ".odp", ".otp"]) {
    fs.writeFileSync(path.join(root, `sample${ext}`), await makeOdf(`MCPedia ${ext} text`));
  }
}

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

async function makeDocx(text) {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  zip.folder("_rels")?.file(
    ".rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  );
  zip.folder("word")?.file(
    "document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${escapeXml(text)}</w:t></w:r></w:p></w:body></w:document>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

async function makePptx(text) {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/></Types>`,
  );
  zip.folder("ppt")?.folder("slides")?.file(
    "slide1.xml",
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${escapeXml(text)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  );
  zip.folder("ppt")?.folder("notesSlides")?.file(
    "notesSlide1.xml",
    `<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>${escapeXml(text)} notes</a:t></a:r></a:p></p:notes>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

async function makeXlsx(text) {
  const zip = new JSZip();
  zip.folder("xl")?.file(
    "workbook.xml",
    `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  );
  zip.folder("xl")?.folder("_rels")?.file(
    "workbook.xml.rels",
    `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
  );
  zip.folder("xl")?.file("sharedStrings.xml", `<sst><si><t>${escapeXml(text)}</t></si></sst>`);
  zip.folder("xl")?.folder("worksheets")?.file(
    "sheet1.xml",
    `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>42</v></c></row></sheetData></worksheet>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

async function makeOdf(text) {
  const zip = new JSZip();
  zip.file(
    "content.xml",
    `<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><text:p>${escapeXml(text)}</text:p></office:body></office:document-content>`,
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

function escapeXml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
