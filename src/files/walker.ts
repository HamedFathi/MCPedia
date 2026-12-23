import { type Dirent, readdir, readFileSync, statSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { globby, isIgnoredByIgnoreFiles } from "globby";
import type { FilesConfig } from "../config/schema.js";
import { RAG_DIR } from "../core/paths.js";
import { logger } from "../core/logger.js";
import { CREDENTIAL_FILE_EXCLUDES } from "./defaultExcludes.js";
import { isSupportedDocumentExtension } from "./documentText.js";

export interface DiscoveredFile {
  absPath: string;
  relPath: string;
  ext: string;
  sizeBytes: number;
}

type ReaddirCallback = (error: NodeJS.ErrnoException | null, entries: Dirent[]) => void;

const ALWAYS_IGNORE = [`**/${RAG_DIR}/**`, "**/.git/**"];

/**
 * An exclude for whole directories with literal names. It cannot hide a
 * .gitignore whose rules matter; a wildcard directory name could.
 * shortcut: other excludes are still searched for rules, widen if link cycles in them are slow.
 */
const LITERAL_DIRECTORY_EXCLUDE = /^(?:\*\*\/)?(?:(?!\.gitignore\/)\.?\w[\w.-]*\/)+\*\*$/;

/**
 * Discover files honoring include/exclude globs, an extension allow-list,
 * and .gitignore (globby reads nested .gitignore files when `gitignore` is on).
 */
export async function discoverFiles(root: string, files: FilesConfig): Promise<DiscoveredFile[]> {
  const patterns = files.include.length > 0 ? files.include : ["**/*"];

  // Build the Git-ignore predicate separately. Passing `.gitignore` itself in
  // globby's `ignore` option prevents globby from reading that file. MCPedia
  // intentionally excludes `.gitignore` from results while still honoring its
  // rules, so discovery and result filtering must remain separate operations.
  // This search does not know files.exclude, so it only records directories it
  // cannot list; the file search below still fails on any that it has to open.
  // globby never follows links for a pattern named exactly ".gitignore", so when
  // links are followed the same name is also searched for as a wildcard, outside
  // excluded directories, whose link cycles could keep that search from ending.
  const linkedRules = files.followSymlinks ? ["**/.gitignor[e]"] : [];
  const linkedExcludes = files.followSymlinks
    ? files.exclude.filter((pattern) => LITERAL_DIRECTORY_EXCLUDE.test(pattern))
    : [];
  const unlisted = new Map<string, Error>();
  const isIgnoredByGit = files.respectGitignore
    ? await isIgnoredByIgnoreFiles(linkedRules, {
        cwd: root,
        gitignore: true,
        ignore: linkedExcludes,
        fs: {
          readdir: ((dir: string, options: { withFileTypes: true }, done: ReaddirCallback) => {
            readdir(dir, options, (error, entries) => {
              if (error) unlisted.set(dir, error);
              done(null, entries ?? []);
            });
          }) as typeof readdir,
        },
      })
    : null;

  // Credential names match in any letter case (server.PEM); other patterns stay case-sensitive.
  // Only patterns still configured apply, so removing one keeps working.
  const credentialExcludes = files.exclude
    .filter((pattern) => CREDENTIAL_FILE_EXCLUDES.includes(pattern))
    .map((pattern) => pattern.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`));

  const matched = await globby(patterns, {
    cwd: root,
    gitignore: false,
    ignore: [...files.exclude, ...credentialExcludes, ...ALWAYS_IGNORE],
    dot: true,
    onlyFiles: true,
    followSymbolicLinks: files.followSymlinks,
    absolute: false,
    // Never open a directory .gitignore ignores: it may be unreadable, and nothing below it can be re-included.
    fs: {
      readdir: ((dir: string, options: { withFileTypes: true }, done: ReaddirCallback) => {
        if (isIgnoredByGit?.(`${dir}/`)) done(null, []);
        else readdir(dir, options, done);
      }) as typeof readdir,
    },
  });

  // Rules may be missing for files below an unlisted directory (reached by a
  // literal include, or listed on the second try): fail instead of indexing them.
  if (unlisted.size > 0) {
    const realRoot = await realpath(root);
    for (const rel of matched) {
      if (isIgnoredByGit?.(rel)) continue;
      for (const [dir, error] of unlisted) {
        if (!path.relative(dir, path.join(realRoot, rel)).startsWith(`..${path.sep}`)) throw error;
      }
    }
  }

  const allow = new Set(files.extensions.map((e) => e.toLowerCase()));
  const out: DiscoveredFile[] = [];

  for (const rel of matched) {
    if (isIgnoredByGit?.(rel)) {
      logger.debug(`skip (.gitignore): ${rel}`);
      continue;
    }

    const ext = path.extname(rel).toLowerCase();
    const isDocument = isSupportedDocumentExtension(ext);
    // Document files are intentionally allowed even when a code/text extension
    // allow-list is configured, because many existing MCPedia configs use
    // extensions as a source-code filter. Use files.exclude to opt out of docs.
    if (allow.size > 0 && !allow.has(ext) && !isDocument) continue;

    const abs = path.join(root, rel);
    let size = 0;
    try {
      size = statSync(abs).size;
    } catch {
      continue;
    }
    const maxSize = isDocument ? files.documentMaxFileSizeBytes : files.maxFileSizeBytes;
    if (size > maxSize) {
      logger.debug(`skip (too large: ${size}b > ${maxSize}b): ${rel}`);
      continue;
    }
    if (isBinary(abs) && !isDocument) {
      logger.debug(`skip (binary): ${rel}`);
      continue;
    }
    out.push({ absPath: abs, relPath: rel, ext, sizeBytes: size });
  }

  return out.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

/** Cheap binary sniff: a NUL byte in the first 8KB implies non-text. */
function isBinary(absPath: string): boolean {
  try {
    const fd = readFileSync(absPath).subarray(0, 8192);
    return fd.includes(0);
  } catch {
    return true;
  }
}
