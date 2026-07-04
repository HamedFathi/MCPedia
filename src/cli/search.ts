import pc from "picocolors";
import { resolveRagPaths, requireInitialized } from "../core/paths.js";
import { loadConfig } from "../config/loader.js";
import { runSearch } from "../rag/searcher.js";
import { logger } from "../core/logger.js";

export async function searchCommand(query: string, opts: { topK?: string }): Promise<void> {
  const paths = resolveRagPaths();
  requireInitialized(paths);
  const cfg = loadConfig(paths);
  const topK = opts.topK ? Number(opts.topK) : cfg.search.topK;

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
