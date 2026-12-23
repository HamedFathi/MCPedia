import { loadConfig } from "../config/loader.js";
import { McpediaError } from "../core/errors.js";
import { requireInitialized, resolveRagPaths } from "../core/paths.js";
import { buildTree } from "../tree/tree.js";

export async function treeCommand(
  folderPath: string | undefined,
  options: { maxDepth?: string; absolutePaths?: boolean },
): Promise<void> {
  const paths = resolveRagPaths();
  requireInitialized(paths);
  const config = loadConfig(paths);
  const maxDepth = parseMaxDepth(options.maxDepth);
  const tree = await buildTree(paths.root, config.files, {
    folderPath,
    maxDepth,
    showAbsolutePaths: options.absolutePaths ?? false,
  });
  process.stdout.write(`${tree}\n`);
}

function parseMaxDepth(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (value.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
    throw new McpediaError("--max-depth must be a non-negative integer.", {
      hint: "Omit it for unlimited depth, or use values such as 0, 1, 2, or 10.",
    });
  }
  return parsed;
}
