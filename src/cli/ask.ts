import pc from "picocolors";
import { resolveRagPaths, requireInitialized } from "../core/paths.js";
import { loadConfig } from "../config/loader.js";
import { runAsk } from "../rag/asker.js";
import { logger } from "../core/logger.js";

export async function askCommand(question: string): Promise<void> {
  const paths = resolveRagPaths();
  requireInitialized(paths);
  const cfg = loadConfig(paths);

  logger.info(`Retrieving context and asking ${cfg.llm.provider}:${cfg.llm.model} …`);
  const { answer, sources } = await runAsk(paths, cfg, question);

  process.stdout.write(`${answer.trim()}\n`);
  process.stdout.write(`\n${pc.dim("Sources:")}\n`);
  for (const [i, s] of sources.entries()) {
    process.stdout.write(pc.dim(`  [${i + 1}] ${s.path}:${s.startLine}-${s.endLine}\n`));
  }
}
