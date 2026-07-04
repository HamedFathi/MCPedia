import { detectLanguageForFile } from "../chunking/treeSitterLoader.js";

export type FileKind = { type: "code"; language: string } | { type: "text" };

/**
 * Classify a file using the language pack's own path/extension/shebang catalog.
 * This automatically covers every grammar known by the installed pack rather
 * than maintaining a small, error-prone extension table inside MCPedia.
 */
export async function classifyFile(
  relPath: string,
  source: string,
  languageOverrides: Record<string, string> = {},
): Promise<FileKind> {
  const language = await detectLanguageForFile(relPath, source, languageOverrides);
  return language ? { type: "code", language } : { type: "text" };
}
