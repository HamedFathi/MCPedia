import { readFileSync } from "node:fs";
import type { ChunkingConfig } from "../config/schema.js";
import type { DiscoveredFile } from "../files/walker.js";
import { classifyFile } from "../files/languages.js";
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
    let source: string;
    try {
      source = readFileSync(file.absPath, "utf8");
    } catch (e) {
      logger.warn(`Could not read ${file.relPath}: ${toError(e).message}`);
      return null;
    }
    if (source.trim().length === 0) return null;

    const kind = await classifyFile(file.relPath, source, this.cfg.languageOverrides);

    if (kind.type === "code" && this.cfg.codeAware) {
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
      language: kind.type === "code" ? kind.language : "text",
      strategy: "text",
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
