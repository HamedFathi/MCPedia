import { readFileSync } from "node:fs";
import { McpediaError, toError } from "../core/errors.js";
import { logger } from "../core/logger.js";
import {
  canonicalLanguageName,
  detectLanguageForFile,
  loadLanguagePack,
  type LanguagePackModule,
} from "../chunking/treeSitterLoader.js";

export interface GrammarOptions {
  all?: boolean;
  list?: boolean;
  detect?: string;
}

function requireLanguage(pack: LanguagePackModule, raw: string): string {
  const canonical = canonicalLanguageName(raw);
  if (!pack.hasLanguage(canonical)) {
    throw new McpediaError(`Unknown Tree-sitter language "${raw}".`, {
      hint:
        `The canonical name may differ from the display name. ` +
        `For example, C# is "csharp", not "c_sharp". Run \`mcpedia grammars --list\` to see the full catalog.`,
    });
  }
  return canonical;
}

/**
 * Inspect, detect, list, download, or prefetch grammars.
 */
export async function grammarsCommand(
  languages: string[],
  options: GrammarOptions = {},
): Promise<void> {
  let pack: LanguagePackModule;
  try {
    pack = await loadLanguagePack();
  } catch (error) {
    throw new McpediaError("Could not load the Tree-sitter language-pack runtime.", {
      hint:
        "Run a clean install with `npm ci`. On Windows, install the latest Microsoft Visual C++ v14 x64 Redistributable.",
      cause: toError(error),
    });
  }

  try {
    if (options.detect) {
      let source = "";
      try {
        source = readFileSync(options.detect, "utf8");
      } catch {
        // The path need not exist; its name alone can identify the grammar.
      }
      const detected = await detectLanguageForFile(options.detect, source);
      process.stdout.write(
        detected
          ? `${options.detect}: ${detected}\n`
          : `${options.detect}: no language detected (use chunking.languageOverrides if needed)\n`,
      );
      return;
    }

    if (options.list) {
      const supported = pack.manifestLanguages().sort();
      process.stdout.write(`Supported Tree-sitter grammars (${supported.length}):\n`);
      process.stdout.write(`${supported.join("\n")}\n`);
      return;
    }

    if (options.all) {
      logger.warn("Downloading every supported grammar can use substantial bandwidth and disk space.");
      const count = pack.downloadAll();
      logger.success(`Tree-sitter grammar bundle ready (${count} cached/loadable grammars).`);
      logger.info(`Grammar cache: ${pack.cacheDir()}`);
      return;
    }

    if (languages.length === 0) {
      const downloaded = pack.downloadedLanguages().sort();
      process.stdout.write(`Tree-sitter cache: ${pack.cacheDir()}\n`);
      process.stdout.write(
        downloaded.length > 0
          ? `Downloaded grammars (${downloaded.length}): ${downloaded.join(", ")}\n`
          : "Downloaded grammars: none yet\n",
      );
      process.stdout.write("Detect a file: mcpedia grammars --detect src/example.cs\n");
      process.stdout.write("List all canonical names: mcpedia grammars --list\n");
      process.stdout.write("Pre-download selected: mcpedia grammars csharp typescript python\n");
      process.stdout.write("Pre-download all: mcpedia grammars --all\n");
      return;
    }

    const unique = [
      ...new Set(languages.map((name) => requireLanguage(pack, name)).filter(Boolean)),
    ];
    logger.info(`Downloading/verifying Tree-sitter grammars: ${unique.join(", ")} …`);
    pack.prefetch(unique);
    for (const language of unique) {
      const parser = pack.getParser(language);
      const tree = parser.parse("");
      if (!tree) throw new Error(`Parser for "${language}" returned no tree.`);
      logger.success(`Tree-sitter grammar ready: ${language}`);
    }
    logger.info(`Grammar cache: ${pack.cacheDir()}`);
  } catch (error) {
    if (error instanceof McpediaError) throw error;
    throw new McpediaError("Tree-sitter grammar setup failed.", {
      hint:
        "Check access to GitHub Releases, proxy/firewall settings, and write permission for the grammar cache. Use canonical names such as `csharp`.",
      cause: toError(error),
    });
  }
}
