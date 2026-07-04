import { resolveRagPaths, requireInitialized } from "../core/paths.js";
import { loadConfig } from "../config/loader.js";
import { runIndex } from "../rag/indexer.js";
import { logger } from "../core/logger.js";

export async function indexCommand(): Promise<void> {
  const paths = resolveRagPaths();
  requireInitialized(paths);
  const cfg = loadConfig(paths);

  logger.info("Rebuilding index from scratch…");
  const start = Date.now();
  const result = await runIndex(paths, cfg);
  const secs = ((Date.now() - start) / 1000).toFixed(1);
  logger.success(`Indexed ${result.chunks} chunks from ${result.files} files in ${secs}s.`);
}
