import path from "node:path";
import type { Parser } from "@xberg-io/tree-sitter-language-pack";
import { logger } from "../core/logger.js";
import { ensureTreeSitterWindowsBindingReady } from "../native/treeSitterWindowsRepair.js";

/**
 * Loads parsers directly from @xberg-io/tree-sitter-language-pack.
 *
 * Important: this deliberately does NOT import the separate `tree-sitter`
 * npm package. The language pack already exposes its own N-API Parser and
 * detection APIs, avoiding Node ABI coupling while preserving real parsing.
 */
export interface LanguagePackModule {
  getParser(name: string): Parser;
  hasLanguage(name: string): boolean;
  detectLanguage(filePath: string): string | null;
  detectLanguageFromContent(content: string): string | null;
  cacheDir(): string;
  downloadedLanguages(): string[];
  manifestLanguages(): string[];
  downloadAll(): number;
  prefetch(names: string[]): void;
}

type ParserResult = { ok: true; parser: Parser } | { ok: false; error: Error };

const cache = new Map<string, ParserResult>();
let packPromise: Promise<LanguagePackModule> | undefined;

/** Common user spellings mapped to the pack's canonical grammar keys. */
const LANGUAGE_ALIASES = new Map(Object.entries({
  "c#": "csharp",
  "c-sharp": "csharp",
  c_sharp: "csharp",
  "f#": "fsharp",
  "f-sharp": "fsharp",
  f_sharp: "fsharp",
  "c++": "cpp",
  "objective-c": "objc",
  objective_c: "objc",
  protobuf: "proto",
  powershell: "powershell",
}));

/**
 * Extra path mappings for common project files that are syntactically another
 * supported language but are not covered by the package's extension table.
 */
const BUILTIN_PATH_OVERRIDES = new Map(Object.entries({
  "cmakelists.txt": "cmake",
  ".csproj": "xml",
  ".fsproj": "xml",
  ".vbproj": "xml",
  ".vcxproj": "xml",
  ".props": "xml",
  ".targets": "xml",
  ".nuspec": "xml",
  ".resx": "xml",
  ".xaml": "xml",
  ".slnx": "xml",
  ".mdx": "markdown",
}));

/** Plain text extensions that should not be mistaken for a niche grammar. */
const PLAIN_TEXT_EXTENSIONS = new Set([".txt", ".log"]);

export async function loadLanguagePack(): Promise<LanguagePackModule> {
  packPromise ??= (async () => {
    const repair = ensureTreeSitterWindowsBindingReady();
    if (repair.status === "failed") {
      throw new Error(
        `${repair.message} Run \`mcpedia doctor\` for a detailed diagnosis and guarded repair.`,
      );
    }
    if (repair.status === "patched") {
      logger.success(repair.message);
    }

    const { Pack, detectLanguage, detectLanguageFromContent } = await import(
      "@xberg-io/tree-sitter-language-pack"
    );
    const pack = Pack.new();
    return {
      getParser: (name) => pack.parser(name),
      hasLanguage: (name) => pack.hasLanguage(name),
      detectLanguage,
      detectLanguageFromContent,
      cacheDir: () => pack.cacheDir(),
      downloadedLanguages: () => pack.downloadedLanguages(),
      manifestLanguages: () => pack.manifestLanguages(),
      downloadAll: () => pack.downloadAll(),
      prefetch: (names) => pack.prefetch(names),
    };
  })();
  return packPromise;
}

export function canonicalLanguageName(name: string): string {
  const normalized = name.trim().toLowerCase();
  return LANGUAGE_ALIASES.get(normalized) ?? normalized;
}

function configuredOverride(
  relPath: string,
  overrides: Record<string, string>,
): string | undefined {
  const normalizedPath = relPath.replaceAll("\\", "/").toLowerCase();
  const basename = path.posix.basename(normalizedPath);
  const ext = path.posix.extname(normalizedPath);
  const entries = Object.entries(overrides);
  for (const key of [normalizedPath, basename, ext]) {
    const match = entries.find(([candidate]) => candidate.replaceAll("\\", "/").toLowerCase() === key);
    if (match) return match[1];
  }
  return undefined;
}

/**
 * Detect a canonical grammar for a file using, in order:
 * 1. user overrides, 2. MCPedia's project-file overrides,
 * 3. the language pack's 426-language path detector, 4. shebang detection.
 */
export async function detectLanguageForFile(
  relPath: string,
  source: string,
  overrides: Record<string, string> = {},
): Promise<string | null> {
  const pack = await loadLanguagePack();
  const normalizedPath = relPath.replaceAll("\\", "/");
  const basename = path.posix.basename(normalizedPath).toLowerCase();
  const ext = path.posix.extname(normalizedPath).toLowerCase();

  const userChoice = configuredOverride(normalizedPath, overrides);
  if (userChoice) {
    const canonical = canonicalLanguageName(userChoice);
    if (canonical === "text" || canonical === "none") return null;
    return pack.hasLanguage(canonical) ? canonical : canonical;
  }

  const builtIn = BUILTIN_PATH_OVERRIDES.get(basename) ?? BUILTIN_PATH_OVERRIDES.get(ext);
  if (builtIn) return builtIn;

  if (PLAIN_TEXT_EXTENSIONS.has(ext)) return null;

  // The pack matches names such as Dockerfile only against the whole string it is given.
  const detected =
    pack.detectLanguage(normalizedPath) ?? pack.detectLanguage(path.posix.basename(normalizedPath));
  if (detected) return canonicalLanguageName(detected);

  const shebangLanguage = pack.detectLanguageFromContent(source);
  return shebangLanguage ? canonicalLanguageName(shebangLanguage) : null;
}

/** Return a cached, language-configured parser. */
export async function getParserFor(name: string): Promise<Parser | null> {
  const canonical = canonicalLanguageName(name);
  const cached = cache.get(canonical);
  if (cached) return cached.ok ? cached.parser : null;

  try {
    const pack = await loadLanguagePack();
    const parser = pack.getParser(canonical);
    cache.set(canonical, { ok: true, parser });
    return parser;
  } catch (error) {
    const normalized = error instanceof Error ? error : new Error(String(error));
    cache.set(canonical, { ok: false, error: normalized });
    logger.warn(
      `Tree-sitter grammar "${canonical}" could not be loaded: ${normalized.message}. ` +
        "Code-aware chunking will use the text fallback for this language. " +
        `Verify the canonical name with \`mcpedia grammars --detect <file>\` or pre-download it with \`mcpedia grammars ${canonical}\`.`,
    );
    return null;
  }
}

/** Test/diagnostic helper: forget cached parser failures and successes. */
export function clearParserCache(): void {
  cache.clear();
  packPromise = undefined;
}
