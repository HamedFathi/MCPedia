import { existsSync } from "node:fs";
import path from "node:path";
import { McpediaError } from "./errors.js";

export const RAG_DIR = ".rag";
export const CONFIG_FILE = "config.yaml";

export interface RagPaths {
  /** Absolute path to the project root the .rag lives in. */
  root: string;
  /** Absolute path to the .rag directory. */
  ragDir: string;
  /** Absolute path to config.yaml. */
  configPath: string;
  /** Absolute path to the LanceDB store directory (resolved from config later). */
  storeDir: (relative: string) => string;
}

export function resolveRagPaths(root?: string): RagPaths {
  const selectedRoot = root?.trim() || process.env.MCPEDIA_ROOT?.trim() || process.cwd();
  const absRoot = path.resolve(selectedRoot);
  const ragDir = path.join(absRoot, RAG_DIR);
  return {
    root: absRoot,
    ragDir,
    configPath: path.join(ragDir, CONFIG_FILE),
    storeDir: (relative: string) => path.join(ragDir, relative),
  };
}

export function requireInitialized(paths: RagPaths): void {
  if (!existsSync(paths.configPath)) {
    throw new McpediaError(`No ${RAG_DIR}/${CONFIG_FILE} found in ${paths.root}.`, {
      hint: "Run `mcpedia init` first to create the .rag folder and config.yaml.",
    });
  }
}
