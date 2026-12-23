import pc from "picocolors";
import { McpediaError } from "../core/errors.js";
import { resolveRagPaths, requireInitialized } from "../core/paths.js";
import { loadConfig } from "../config/loader.js";
import { runSearch } from "../rag/searcher.js";
import { logger } from "../core/logger.js";

export async function searchCommand(query: string, opts: { topK?: string }): Promise<void> {
  const paths = resolveRagPaths();
  requireInitialized(paths);
  const cfg = loadConfig(paths);
  const topK = parseTopK(opts.topK) ?? cfg.search.topK;

  const hits = await runSearch(paths, cfg, query, topK);
  if (hits.length === 0) {
    logger.warn("No matches.");
    return;
  }

  // Results to stdout (pipeable); headers colored to stderr-independent stdout.
  for (const [i, h] of hits.entries()) {
    const loc = `${h.path}:${h.startLine}-${h.endLine}`;
    const sym = h.symbol ? ` (${h.symbol})` : "";
    process.stdout.write(
      `${pc.bold(pc.cyan(`#${i + 1}`))} ${pc.green(loc)}${sym} ` +
        `${pc.dim(`[${h.language} · ${h.score.toFixed(3)}]`)}\n`,
    );
    process.stdout.write(`${h.text.trim()}\n\n`);
  }
}

function parseTopK(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new McpediaError("--top-k must be a positive integer.", {
      hint: "Omit it to use search.topK from .rag/config.yaml, or use values such as 1, 5, or 20.",
    });
  }
  return parsed;
}
