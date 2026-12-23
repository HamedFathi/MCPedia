#!/usr/bin/env node
import { Command } from "commander";
import { logger, type LogLevel } from "./core/logger.js";
import { isMcpediaError, toError } from "./core/errors.js";
import { initCommand } from "./cli/init.js";
import { indexCommand } from "./cli/index-cmd.js";
import { searchCommand } from "./cli/search.js";
import { askCommand } from "./cli/ask.js";
import { mcpCommand } from "./cli/mcp.js";
import { grammarsCommand } from "./cli/grammars.js";
import { doctorCommand } from "./cli/doctor.js";
import { treeCommand } from "./cli/tree.js";
import { APP_VERSION } from "./core/version.js";

const program = new Command();

program
  .name("mcpedia")
  .description("Local RAG + MCP over any folder: index, hybrid-search, ask, and serve MCP.")
  .version(APP_VERSION)
  .option("-v, --verbose", "verbose (debug) logging")
  .option("-q, --quiet", "errors only")
  .hook("preAction", (thisCmd) => {
    const o = thisCmd.opts<{ verbose?: boolean; quiet?: boolean }>();
    const level: LogLevel = o.verbose ? "debug" : o.quiet ? "error" : "info";
    logger.setLevel(level);
  });

program
  .command("init")
  .description("Create the .rag folder and config.yaml in the current directory.")
  .action(wrap(initCommand));

program
  .command("index")
  .description("Build (or rebuild from scratch) the RAG store for this directory.")
  .action(wrap(indexCommand));

program
  .command("search")
  .argument("<query...>", "the search query")
  .option("-k, --top-k <n>", "number of results")
  .description("Hybrid semantic search over the indexed files.")
  .action(wrap((parts: string[], opts) => searchCommand(parts.join(" "), opts)));

program
  .command("ask")
  .argument("<question...>", "your question")
  .description("Answer a question using retrieved context + your configured LLM.")
  .action(wrap((parts: string[]) => askCommand(parts.join(" "))));

program
  .command("grammars")
  .argument("[languages...]", "canonical language names to download and verify")
  .option("-a, --all", "download every grammar available in the remote bundle")
  .option("-l, --list", "list all canonical grammar names from the remote manifest")
  .option("--detect <path>", "detect the canonical grammar for a file path")
  .description("Inspect, detect, list, or pre-download Tree-sitter grammars.")
  .action(wrap((languages: string[], options) => grammarsCommand(languages, options)));

program
  .command("doctor")
  .option("--check-only", "inspect the Tree-sitter native binding without modifying it")
  .description("Diagnose and safely repair the Windows x64 Tree-sitter native binding.")
  .action(wrap((options) => doctorCommand(options)));

program
  .command("tree")
  .argument("[folderPath]", "relative or absolute folder inside the project; default is the project root")
  .option("-d, --max-depth <n>", "maximum depth; omit for unlimited")
  .option("--absolute-paths", "print the absolute path of every tree entry")
  .description("Print a live directory tree using the configured discovery and ignore rules.")
  .action(wrap((folderPath: string | undefined, options) => treeCommand(folderPath, options)));

program
  .command("mcp")
  .argument("[root]", "project root containing .rag/config.yaml; client-safe alternative to --root")
  .option("-r, --root <path>", "project root containing .rag/config.yaml; use this for multiple MCPedia servers in one client")
  .description("Start a standalone stdio MCP server (search + tree) for a project.")
  .action(wrap((root: string | undefined, options) =>
    mcpCommand({ root: root?.trim() || options.root }),
  ));

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  // The MCP transport listens too and closes the server itself.
  if (process.stdout.listenerCount("error") > 1) return;
  // The reader stopped early, as in `mcpedia search ... | head`.
  if (error.code === "EPIPE") process.exit();
  handleFatal(error);
});

program.parseAsync(process.argv).catch(handleFatal);

/** Wrap an async action so all errors funnel through one handler. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function wrap<T extends any[]>(fn: (...args: T) => Promise<void>) {
  return async (...args: T): Promise<void> => {
    try {
      await fn(...args);
    } catch (e) {
      handleFatal(e);
    }
  };
}

function handleFatal(e: unknown): never {
  if (isMcpediaError(e)) {
    logger.error(e.message);
    if (e.hint) logger.info(e.hint);
    logCauses(e);
    process.exit(e.exitCode);
  }
  logger.error(toError(e).message);
  logger.debug(toError(e).stack ?? "");
  logCauses(toError(e));
  process.exit(1);
}

/** Log messages and codes only: SDK error objects can hold request headers and keys. */
function logCauses(error: Error): void {
  let cause = error.cause;
  // The depth limit guards against cyclic causes.
  for (let depth = 0; cause && depth < 10; depth++) {
    const { name, message, code, cause: next }: NodeJS.ErrnoException = toError(cause);
    logger.debug(`Caused by: ${safeFirstLine(message) || name}${code ? ` [${code}]` : ""}`);
    cause = next;
  }
}

/** Later lines can quote config.yaml; URLs and rejected header values can hold credentials. */
function safeFirstLine(message: string): string {
  return message
    .replace(/(Headers\.\w+: )".*"/s, '$1"***"')
    .replace(/\/\/[^\s/]*@/g, "//***@")
    .split("\n", 1)[0]!
    .trim();
}
