import { readFileSync } from "node:fs";
import type { ChunkingConfig } from "../config/schema.js";
import type { DiscoveredFile } from "../files/walker.js";
import { classifyFile, type FileKind } from "../files/languages.js";
import {
  documentLanguageForExtension,
  extractDocumentText,
  isSupportedDocumentExtension,
} from "../files/documentText.js";
import { Tokenizer } from "./tokenizer.js";
import { RecursiveTextSplitter, lineRange } from "./recursiveTextSplitter.js";
import { getParserFor } from "./treeSitterLoader.js";
import { chunkCode } from "./codeChunker.js";
import type { FileChunks, Chunk } from "./types.js";
import { logger } from "../core/logger.js";
import { toError } from "../core/errors.js";

export class Chunker {
  private readonly tokenizer: Tokenizer;
  private readonly textSplitter: RecursiveTextSplitter;
  private warnedDetection = false;

  constructor(private readonly cfg: ChunkingConfig) {
    this.tokenizer = new Tokenizer(cfg.encoding);
    this.textSplitter = new RecursiveTextSplitter(this.tokenizer, {
      chunkSize: cfg.chunkSize,
      chunkOverlap: cfg.chunkOverlap,
      separators: cfg.separators.map(toLf),
    });
  }

  async chunkFile(file: DiscoveredFile): Promise<FileChunks | null> {
    const isDocument = isSupportedDocumentExtension(file.ext);
    let source: string;
    try {
      source = isDocument ? await extractDocumentText(file) : readFileSync(file.absPath, "utf8");
    } catch (e) {
      const action = isDocument ? "extract text from" : "read";
      logger.warn(`Could not ${action} ${file.relPath}: ${toError(e).message}`);
      return null;
    }
    source = toLf(source); // separators are written with "\n"; line numbers do not change
    if (source.trim().length === 0) return null;

    const kind = isDocument
      ? { type: "text" as const }
      : await this.classify(file.relPath, source);

    // Markdown is prose: it keeps its language label but uses the text strategy.
    if (!isDocument && kind.type === "code" && kind.language !== "markdown" && this.cfg.codeAware) {
      const parser = await getParserFor(kind.language);
      if (parser) {
        try {
          const chunks = chunkCode(
            source,
            parser,
            this.tokenizer,
            this.cfg.chunkSize,
            this.textSplitter,
          );
          if (chunks.length > 0) {
            return { relPath: file.relPath, language: kind.language, strategy: "tree-sitter", chunks };
          }
        } catch (e) {
          logger.debug(`tree-sitter failed on ${file.relPath}: ${toError(e).message}`);
        }
      }
    }

    // Text fallback (markdown, plain text, or unsupported/failed code).
    const chunks: Chunk[] = this.textSplitter.splitWithOffsets(source).map((piece) => ({
      text: piece.text,
      ...lineRange(source, piece),
    }));
    return {
      relPath: file.relPath,
      language: isDocument ? documentLanguageForExtension(file.ext) : kind.type === "code" ? kind.language : "text",
      strategy: isDocument ? "document" : "text",
      chunks,
    };
  }

  /** Without a loadable language pack every file is text; warn once, not per file. */
  private async classify(relPath: string, source: string): Promise<FileKind> {
    try {
      return await classifyFile(relPath, source, this.cfg.languageOverrides);
    } catch (e) {
      const message = `Language detection failed on ${relPath}: ${toError(e).message}`;
      if (this.warnedDetection) {
        logger.debug(message);
      } else {
        this.warnedDetection = true;
        logger.warn(`${message} (affected files are split as plain text; run \`mcpedia doctor\` to diagnose)`);
      }
      return { type: "text" };
    }
  }

  dispose(): void {
    this.tokenizer.free();
  }
}

function toLf(text: string): string {
  return text.replaceAll("\r\n", "\n");
}
