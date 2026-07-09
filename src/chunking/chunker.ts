import { readFileSync } from "node:fs";
import type { ChunkingConfig } from "../config/schema.js";
import type { DiscoveredFile } from "../files/walker.js";
import { classifyFile } from "../files/languages.js";
import {
  documentLanguageForExtension,
  extractDocumentText,
  isSupportedDocumentExtension,
} from "../files/documentText.js";
import { Tokenizer } from "./tokenizer.js";
import { RecursiveTextSplitter } from "./recursiveTextSplitter.js";
import { getParserFor } from "./treeSitterLoader.js";
import { chunkCode } from "./codeChunker.js";
import type { FileChunks, Chunk } from "./types.js";
import { logger } from "../core/logger.js";
import { toError } from "../core/errors.js";

export class Chunker {
  private readonly tokenizer: Tokenizer;
  private readonly textSplitter: RecursiveTextSplitter;

  constructor(private readonly cfg: ChunkingConfig) {
    this.tokenizer = new Tokenizer(cfg.encoding);
    this.textSplitter = new RecursiveTextSplitter(this.tokenizer, {
      chunkSize: cfg.chunkSize,
      chunkOverlap: cfg.chunkOverlap,
      separators: cfg.separators,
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
    if (source.trim().length === 0) return null;

    const kind = isDocument
      ? { type: "text" as const }
      : await classifyFile(file.relPath, source, this.cfg.languageOverrides);

    if (!isDocument && kind.type === "code" && this.cfg.codeAware) {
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
    const chunks: Chunk[] = this.textSplitter.split(source).map((text) => ({
      text,
      ...lineRange(source, text),
    }));
    return {
      relPath: file.relPath,
      language: isDocument ? documentLanguageForExtension(file.ext) : kind.type === "code" ? kind.language : "text",
      strategy: isDocument ? "document" : "text",
      chunks,
    };
  }

  dispose(): void {
    this.tokenizer.free();
  }
}

/** Approximate 1-based line range of a chunk within its source. */
function lineRange(source: string, chunk: string): { startLine: number; endLine: number } {
  const idx = source.indexOf(chunk.slice(0, 64));
  const start = idx < 0 ? 0 : source.slice(0, idx).split("\n").length;
  const lines = chunk.split("\n").length;
  return { startLine: Math.max(1, start), endLine: Math.max(1, start) + lines - 1 };
}
