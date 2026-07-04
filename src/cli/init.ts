import { resolveRagPaths, RAG_DIR, CONFIG_FILE } from "../core/paths.js";
import { writeDefaultConfig } from "../config/loader.js";
import { logger } from "../core/logger.js";

export async function initCommand(): Promise<void> {
  const paths = resolveRagPaths();
  writeDefaultConfig(paths);
  logger.success(`Created ${RAG_DIR}/${CONFIG_FILE} in ${paths.root}`);
  logger.info("Next: review the config, then run `mcpedia index`.");
}
