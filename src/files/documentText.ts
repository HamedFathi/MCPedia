import { execFile } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { PDFParse } from "pdf-parse";
import * as mammoth from "mammoth";
import JSZip from "jszip";

const execFileAsync = promisify(execFile);

const PDF_EXTENSIONS = new Set([".pdf"]);
const WORD_EXTENSIONS = new Set([".docx", ".docm", ".dotx", ".dotm"]);
const SPREADSHEET_EXTENSIONS = new Set([".xlsx", ".xlsm", ".xltx", ".xltm"]);
const PRESENTATION_EXTENSIONS = new Set([".pptx", ".pptm", ".ppsx", ".ppsm", ".potx", ".potm"]);
const OPEN_DOCUMENT_EXTENSIONS = new Set([".odt", ".ott", ".ods", ".ots", ".odp", ".otp"]);
const LEGACY_OFFICE_EXTENSIONS = new Set([".doc", ".ppt", ".xls"]);
const RTF_EXTENSIONS = new Set([".rtf"]);

export const DOCUMENT_EXTENSIONS = new Set([
  ...PDF_EXTENSIONS,
  ...WORD_EXTENSIONS,
  ...SPREADSHEET_EXTENSIONS,
  ...PRESENTATION_EXTENSIONS,
  ...OPEN_DOCUMENT_EXTENSIONS,
  ...LEGACY_OFFICE_EXTENSIONS,
  ...RTF_EXTENSIONS,
]);

export interface DocumentFileRef {
  absPath: string;
  relPath: string;
  ext?: string;
}

export function isSupportedDocumentExtension(extOrPath: string): boolean {
  return DOCUMENT_EXTENSIONS.has(normalizeExtension(extOrPath));
}

export function documentLanguageForExtension(extOrPath: string): string {
  const ext = normalizeExtension(extOrPath);
  if (PDF_EXTENSIONS.has(ext)) return "pdf";
  if (WORD_EXTENSIONS.has(ext)) return "docx";
  if (SPREADSHEET_EXTENSIONS.has(ext)) return "xlsx";
  if (PRESENTATION_EXTENSIONS.has(ext)) return "pptx";
  if (OPEN_DOCUMENT_EXTENSIONS.has(ext)) return ext.slice(1);
  if (LEGACY_OFFICE_EXTENSIONS.has(ext)) return ext.slice(1);
  if (RTF_EXTENSIONS.has(ext)) return "rtf";
  return "document";
}

/** Extract indexable plain text from PDF and Office/OpenDocument files. */
export async function extractDocumentText(file: DocumentFileRef): Promise<string> {
  const ext = normalizeExtension(file.ext ?? file.relPath);
  let text: string;

  if (PDF_EXTENSIONS.has(ext)) {
    text = await extractPdfText(file.absPath);
  } else if (WORD_EXTENSIONS.has(ext)) {
    text = await extractWordText(file.absPath);
  } else if (SPREADSHEET_EXTENSIONS.has(ext)) {
    text = await extractSpreadsheetText(file.absPath);
  } else if (PRESENTATION_EXTENSIONS.has(ext)) {
    text = await extractPresentationText(file.absPath);
  } else if (OPEN_DOCUMENT_EXTENSIONS.has(ext)) {
    text = await extractOpenDocumentText(file.absPath);
  } else if (LEGACY_OFFICE_EXTENSIONS.has(ext)) {
    text = await extractLegacyOfficeText(file.absPath, ext);
  } else if (RTF_EXTENSIONS.has(ext)) {
    text = extractRtfText(readFileSync(file.absPath, "utf8"));
  } else {
    throw new Error(`Unsupported document extension: ${ext || "<none>"}`);
  }

  return normalizeDocumentText(text);
}

function normalizeExtension(extOrPath: string): string {
  const ext = extOrPath.startsWith(".") ? extOrPath : path.extname(extOrPath);
  return ext.toLowerCase();
}

async function extractPdfText(absPath: string): Promise<string> {
  const parser = new PDFParse({ data: readFileSync(absPath), cMapUrl: pdfCMapUrl(), cMapPacked: true });
  try {
    const result = await parser.getText({ pageJoiner: "" });
    return result.text;
  } finally {
    await parser.destroy();
  }
}

/** Directory of the predefined CMaps pdf.js needs for many Chinese, Japanese and Korean fonts. */
function pdfCMapUrl(): string | undefined {
  try {
    // pdfjs-dist is a dependency of pdf-parse, so it may be nested below it.
    const pdfParseEntry = createRequire(import.meta.url).resolve("pdf-parse");
    const pdfjsPackage = createRequire(pdfParseEntry).resolve("pdfjs-dist/package.json");
    // pdf.js requires a trailing forward slash, also on Windows.
    return `${path.join(path.dirname(pdfjsPackage), "cmaps")}/`;
  } catch {
    return undefined;
  }
}

async function extractWordText(absPath: string): Promise<string> {
  let text = "";
  await mammoth.convertToHtml(
    { path: absPath },
    {
      // extractRawText drops line breaks, so read the parsed document here and leave no HTML to convert.
      transformDocument: (document) => {
        text = extractWordElementText(document);
        return { ...document, children: [] };
      },
    },
  );
  return text;
}

function extractWordElementText(element: any): string {
  if (element.type === "text") return element.value;
  if (element.type === "tab") return "\t";
  if (element.type === "break") return "\n";
  const text = (element.children ?? []).map(extractWordElementText).join("");
  return element.type === "paragraph" ? `${text}\n\n` : text;
}

async function extractSpreadsheetText(absPath: string): Promise<string> {
  const zip = await JSZip.loadAsync(readFileSync(absPath));
  const sharedStrings = await readSharedStrings(zip);
  const sheets = await readWorkbookSheets(zip);
  const parts: string[] = [];

  for (const sheet of sheets) {
    const xml = await zip.file(sheet.path)?.async("string");
    if (!xml) continue;

    const rows = extractWorksheetRows(xml, sharedStrings);
    if (rows.length === 0) continue;

    parts.push(`Sheet: ${sheet.name}\n${rows.join("\n")}`);
  }

  return parts.join("\n\n");
}

async function extractPresentationText(absPath: string): Promise<string> {
  const zip = await JSZip.loadAsync(readFileSync(absPath));
  const parts: string[] = [];
  const slidePaths = await readSlidePaths(zip);
  const slideNumberByNotePath = new Map<string, number>();
  const namedNotePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(name))
    .sort(naturalPathSort);
  const chartAndDiagramPaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/(?:charts|diagrams)\/.+\.xml$/i.test(name))
    .sort(naturalPathSort);

  for (const [index, slidePath] of slidePaths.entries()) {
    const xml = await zip.file(slidePath)?.async("string");
    const slideText = xml ? extractXmlText(xml) : "";
    if (slideText) parts.push(`Slide ${index + 1}\n${slideText}`);

    for (const rel of await readPartRelationships(zip, slidePath)) {
      if (rel.type?.endsWith("/notesSlide")) slideNumberByNotePath.set(rel.path, index + 1);
    }
  }

  // Notes that no slide refers to come last and unnumbered, so they are not read as another slide's notes.
  for (const notePath of new Set([...slideNumberByNotePath.keys(), ...namedNotePaths])) {
    const xml = await zip.file(notePath)?.async("string");
    const noteText = xml ? extractXmlText(xml) : "";
    const label = `Speaker notes ${slideNumberByNotePath.get(notePath) ?? ""}`.trim();
    if (noteText) parts.push(`${label}\n${noteText}`);
  }

  for (const extraPath of chartAndDiagramPaths) {
    const xml = await zip.file(extraPath)?.async("string");
    const extraText = xml ? extractXmlText(xml) : "";
    if (extraText) parts.push(`${extraPath}\n${extraText}`);
  }

  return parts.join("\n\n");
}

/** Slide parts in presentation order, followed by any the slide list does not reach, in file-name order. */
async function readSlidePaths(zip: JSZip): Promise<string[]> {
  const presentationXml = (await zip.file("ppt/presentation.xml")?.async("string")) ?? "";
  const rels = await readPartRelationships(zip, "ppt/presentation.xml");
  const listed = [...presentationXml.matchAll(/<(?:\w+:)?sldId\b([^>]*)>/g)].flatMap((match) => {
    const relId = parseXmlAttributes(match[1] ?? "").get("r:id");
    const slidePath = rels.find((rel) => rel.id === relId)?.path;
    return slidePath && zip.file(slidePath) ? [slidePath] : [];
  });
  const named = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort(naturalPathSort);
  return [...new Set([...listed, ...named])];
}

async function readPartRelationships(
  zip: JSZip,
  partPath: string,
): Promise<Array<{ id: string | undefined; type: string | undefined; path: string }>> {
  const { dir, base } = path.posix.parse(partPath);
  const relsXml = (await zip.file(`${dir}/_rels/${base}.rels`)?.async("string")) ?? "";
  return [...relsXml.matchAll(/<(?:\w+:)?Relationship\b([^>]*)>/g)].map((match) => {
    const attrs = parseXmlAttributes(match[1] ?? "");
    // Targets are relative to the part's folder, or absolute from the package root.
    const target = path.posix.resolve(`/${dir}`, attrs.get("Target") ?? "").slice(1);
    return { id: attrs.get("Id"), type: attrs.get("Type"), path: target };
  });
}

async function extractOpenDocumentText(absPath: string): Promise<string> {
  const zip = await JSZip.loadAsync(readFileSync(absPath));
  const manifest = (await zip.file("META-INF/manifest.xml")?.async("string")) ?? "";
  // Newer LibreOffice versions encrypt the whole package into one "encrypted-package" entry.
  if (/\bmanifest:full-path=["'](?:content\.xml|encrypted-package)["'][^>]*>\s*<manifest:encryption-data\b/.test(manifest)) {
    throw new Error("OpenDocument file is password-protected");
  }

  const content = await zip.file("content.xml")?.async("string");
  // Change history holds deleted text; inserted text stays in the body.
  return content
    ? extractXmlText(
        content.replace(/<(text|table):tracked-changes\b[^>]*(?<!\/)>[\s\S]*?<\/\1:tracked-changes>/g, ""),
      )
    : "";
}

async function extractLegacyOfficeText(absPath: string, ext: string): Promise<string> {
  let lastError: unknown;
  for (const command of ["soffice", "libreoffice"]) {
    try {
      return await extractLegacyOfficeWithLibreOffice(command, absPath, ext);
    } catch (error) {
      // A missing alternative command must not hide why the installed one failed.
      if (!lastError || !isMissingCommand(error)) lastError = error;
    }
  }

  const reason = isMissingCommand(lastError) ? "requires LibreOffice/soffice in PATH." : "failed.";
  throw new Error(`Legacy Office extraction for ${ext} ${reason} ${errorMessage(lastError)}`.trim());
}

function isMissingCommand(error: unknown): boolean {
  const { code, syscall } = error as NodeJS.ErrnoException;
  return code === "ENOENT" && syscall?.startsWith("spawn") === true;
}

async function extractLegacyOfficeWithLibreOffice(command: string, absPath: string, ext: string): Promise<string> {
  const workDir = mkdtempSync(path.join(os.tmpdir(), "mcpedia-office-"));
  try {
    const inputPath = path.join(workDir, `input${ext}`);
    copyFileSync(absPath, inputPath);

    const modernExt = ext === ".doc" ? ".docx" : ext === ".ppt" ? ".pptx" : ".xlsx";
    await execFileAsync(command, ["--headless", "--convert-to", modernExt.slice(1), "--outdir", workDir, inputPath], {
      timeout: 60_000,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });

    const modernFile = readdirSync(workDir).find((name) => path.extname(name).toLowerCase() === modernExt);
    if (modernFile) {
      const modernPath = path.join(workDir, modernFile);
      const text =
        modernExt === ".docx"
          ? await extractWordText(modernPath)
          : modernExt === ".pptx"
            ? await extractPresentationText(modernPath)
            : await extractSpreadsheetText(modernPath);
      if (text.trim()) return text;
    }

    await execFileAsync(command, ["--headless", "--convert-to", "html", "--outdir", workDir, inputPath], {
      timeout: 60_000,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });

    const htmlFile = readdirSync(workDir).find((name) => path.extname(name).toLowerCase() === ".html");
    if (!htmlFile) throw new Error(`${command} did not produce a usable Office extraction file`);

    return extractHtmlText(readFileSync(path.join(workDir, htmlFile), "utf8"));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

async function readSharedStrings(zip: JSZip): Promise<string[]> {
  const xml = await zip.file("xl/sharedStrings.xml")?.async("string");
  if (!xml) return [];

  return [...xml.matchAll(/<(?:[\w.-]+:)?si(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?si>)/gi)].map((match) =>
    extractXmlText(match[1] ?? ""),
  );
}

async function readWorkbookSheets(zip: JSZip): Promise<Array<{ name: string; path: string }>> {
  const workbookXml = await zip.file("xl/workbook.xml")?.async("string");
  if (!workbookXml) return [];

  const relsXml = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
  const rels = new Map<string, string>();
  if (relsXml) {
    for (const match of relsXml.matchAll(/<(?:[\w.-]+:)?Relationship\b([^>]*)\/>/gi)) {
      const attrs = parseXmlAttributes(match[1] ?? "");
      const id = attrs.get("Id");
      const target = attrs.get("Target");
      if (id && target) rels.set(id, target);
    }
  }

  const sheets: Array<{ name: string; path: string }> = [];
  for (const match of workbookXml.matchAll(/<(?:[\w.-]+:)?sheet\b([^>]*)\/>/gi)) {
    const attrs = parseXmlAttributes(match[1] ?? "");
    const name = attrs.get("name") ?? `Sheet ${sheets.length + 1}`;
    const relId = attrs.get("r:id") ?? attrs.get("id");
    const target = relId ? rels.get(relId) : undefined;
    if (!target) continue;

    sheets.push({ name, path: normalizeZipPath("xl", target) });
  }

  return sheets;
}

function extractWorksheetRows(xml: string, sharedStrings: string[]): string[] {
  const rows: string[] = [];
  for (const rowMatch of xml.matchAll(/<(?:[\w.-]+:)?row\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?row>/gi)) {
    const cells: string[] = [];
    for (const cellMatch of (rowMatch[1] ?? "").matchAll(/<(?:[\w.-]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?c>)/gi)) {
      const attrs = parseXmlAttributes(cellMatch[1] ?? "");
      const body = cellMatch[2] ?? "";
      const value = extractCellValue(attrs.get("t"), body, sharedStrings);
      if (value) cells.push(value);
    }
    const line = cells.join("\t").trim();
    if (line) rows.push(line);
  }
  return rows;
}

function extractCellValue(type: string | undefined, body: string, sharedStrings: string[]): string {
  if (type === "s") {
    const indexText = firstXmlTagText(body, "v");
    const index = Number.parseInt(indexText, 10);
    return Number.isInteger(index) ? (sharedStrings[index] ?? "").trim() : "";
  }
  if (type === "inlineStr") return extractXmlText(body).trim();

  const value = firstXmlTagText(body, "v") || firstXmlTagText(body, "t");
  return value.trim();
}

function firstXmlTagText(xml: string, tag: string): string {
  const match = new RegExp(`<(?:[\\w.-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?${tag}>`, "i").exec(xml);
  return match ? decodeXmlEntities(match[1] ?? "") : "";
}

function parseXmlAttributes(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const match of raw.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    attrs.set(match[1]!, decodeXmlEntities(match[3] ?? match[4] ?? ""));
  }
  return attrs;
}

function normalizeZipPath(baseDir: string, target: string): string {
  const withoutLeadingSlash = target.replace(/^\//, "");
  const fullPath = withoutLeadingSlash.startsWith(`${baseDir}/`)
    ? withoutLeadingSlash
    : `${baseDir}/${withoutLeadingSlash}`;
  return path.posix.normalize(fullPath);
}

function extractXmlText(xml: string): string {
  const withBreaks = xml
    // Formatting runs and zero-width markers can sit inside a word; other tags still separate values.
    .replace(/<((?:a:)?rPr)(?=[\s/>])(?:[^>]*\/>|[\s\S]*?<\/\1>)/g, "")
    .replace(/<\/?(?:a:(?:r|t|fld)|r|t)(?=[\s/>])[^>]*>/g, "")
    .replace(/<\/?text:(?:span|a|(?:bookmark|reference-mark|change)(?:-start|-end)?|soft-page-break)(?=[\s/>])[^>]*>/g, "")
    .replace(/<office:annotation-end\b[^>]*>/g, "")
    .replace(/<\/?(?:w:p|a:p|text:p|text:h|table:table-row)\b[^>]*>/gi, "\n")
    .replace(/<\/?(?:w:tr|w:br|a:br|text:line-break)\b[^>]*>/gi, "\n")
    .replace(/<\/?(?:w:tab|a:tab|text:tab)\b[^>]*>/gi, "\t")
    .replace(/<\/?(?:w:tc|table:table-cell)\b[^>]*>/gi, "\t");

  return decodeXmlEntities(withBreaks.replace(/<[^>]+>/g, " "));
}

function extractHtmlText(html: string): string {
  const withoutNoise = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<head\b[\s\S]*?<\/head>/gi, " ");
  const withBreaks = withoutNoise
    .replace(/<\/?(?:p|div|section|article|h[1-6]|li|tr|br)\b[^>]*>/gi, "\n")
    .replace(/<\/?(?:td|th)\b[^>]*>/gi, "\t");
  return decodeXmlEntities(withBreaks.replace(/<[^>]+>/g, " "));
}

function extractRtfText(rtf: string): string {
  return rtf
    .replace(/\\'[0-9a-f]{2}/gi, (hex) => String.fromCharCode(Number.parseInt(hex.slice(2), 16)))
    .replace(/\\par[d]?\b/g, "\n")
    .replace(/\\line\b/g, "\n")
    .replace(/\\tab\b/g, "\t")
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/\\[^a-z]/gi, "")
    .replace(/[{}]/g, " ");
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, decimal: string) => String.fromCodePoint(Number.parseInt(decimal, 10)))
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function normalizeDocumentText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function naturalPathSort(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}
