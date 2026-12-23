import { randomUUID } from "node:crypto";
import type { Config } from "../config/schema.js";
import type { RagPaths } from "../core/paths.js";
import { discoverFiles } from "../files/walker.js";
import { Chunker } from "../chunking/chunker.js";
import { createEmbeddingProvider } from "../providers/embeddings.js";
import { LanceStore, type StoreRow } from "../store/lance.js";
import { logger } from "../core/logger.js";
import { McpediaError } from "../core/errors.js";

export interface IndexResult {
  /** Files that contributed at least one chunk. */
  files: number;
  chunks: number;
}

/** Full pipeline: discover → chunk → embed → store (from scratch). */
export async function runIndex(paths: RagPaths, cfg: Config): Promise<IndexResult> {
  logger.info(`Discovering files under ${paths.root} …`);
  const files = await discoverFiles(paths.root, cfg.files);
  if (files.length === 0) {
    throw new McpediaError("No indexable files found.", {
      hint: "Check files.include / files.extensions / files.exclude in config.yaml.",
    });
  }
  logger.success(`Found ${files.length} files.`);

  const chunker = new Chunker(cfg.chunking);
  const embeddings = createEmbeddingProvider(cfg.embedding);
  const store = await LanceStore.create(paths, cfg); // published by finalizeIndexes

  let indexedFiles = 0;
  let totalChunks = 0;
  try {
    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      const result = await chunker.chunkFile(file);
      if (!result || result.chunks.length === 0) continue;

      logger.step(i + 1, files.length, `${result.relPath} → ${result.chunks.length} chunks (${result.strategy})`);

      const vectors = await embeddings.embed(result.chunks.map((c) => c.text), "document");
      const rows: StoreRow[] = result.chunks.map((c, idx) => ({
        id: randomUUID(),
        text: c.text,
        vector: vectors[idx]!,
        path: result.relPath,
        language: result.language,
        strategy: result.strategy,
        symbol: c.symbol ?? "",
        startLine: c.startLine,
        endLine: c.endLine,
      }));
      await store.addRows(rows);
      indexedFiles++;
      totalChunks += rows.length;
    }

    if (totalChunks === 0) {
      throw new McpediaError("No chunks were produced from the discovered files.");
    }
    await store.finalizeIndexes(totalChunks);
  } catch (e) {
    await store.discard();
    throw e;
  } finally {
    store.close();
    chunker.dispose();
  }

  return { files: indexedFiles, chunks: totalChunks };
}
