import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { FilesConfig } from "../config/schema.js";
import { McpediaError, toError } from "../core/errors.js";
import { discoverFiles, type DiscoveredFile } from "../files/walker.js";

interface TreeNode {
  children: Map<string, TreeNode>;
  isFile: boolean;
}

export interface TreeOptions {
  /** Project-relative or absolute folder inside the indexed project. Omit for the project root. */
  folderPath?: string;
  /** Maximum levels below the selected folder. Omit for unlimited depth. */
  maxDepth?: number;
  /** Print an absolute path for every entry instead of only its local name. */
  showAbsolutePaths?: boolean;
}

interface ResolvedTreeScope {
  rootPath: string;
  relativePath: string;
  /** Requested path below the root with links kept, or undefined when it does not pass through the root. */
  linkedPath: string | undefined;
}

/** Render a directory tree honoring the same discovery and ignore rules as indexing. */
export async function buildTree(
  root: string,
  files: FilesConfig,
  options: TreeOptions = {},
): Promise<string> {
  const scope = resolveScope(root, options.folderPath);
  const discovered = await discoverFiles(scope.rootPath, { ...files, extensions: [] });
  const treeRoot: TreeNode = { children: new Map(), isFile: false };
  // Discovery reports files behind a followed link under the link's path, not its target's.
  const relativePath =
    (files.followSymlinks && scope.linkedPath && findDiscoveredFolder(discovered, scope.linkedPath)) ||
    scope.relativePath;
  const absolutePath = path.join(scope.rootPath, relativePath);
  const prefix = relativePath ? `${relativePath}/` : "";

  for (const file of discovered) {
    const normalized = file.relPath.replaceAll("\\", "/");
    if (prefix && !normalized.startsWith(prefix)) continue;
    const scopedPath = prefix ? normalized.slice(prefix.length) : normalized;
    if (!scopedPath) continue;

    const parts = scopedPath.split("/").filter(Boolean);
    let node = treeRoot;
    parts.forEach((part, index) => {
      let child = node.children.get(part);
      if (!child) {
        child = { children: new Map(), isFile: index === parts.length - 1 };
        node.children.set(part, child);
      }
      node = child;
    });
  }

  const lines: string[] = [
    `Project root: ${scope.rootPath}`,
    `Tree path: ${absolutePath}`,
    "",
  ];
  const label = options.showAbsolutePaths
    ? absolutePath
    : relativePath
      ? `${relativePath}/`
      : ".";
  lines.push(label);
  render(
    treeRoot,
    "",
    lines,
    0,
    options.maxDepth,
    absolutePath,
    options.showAbsolutePaths ?? false,
  );
  if (treeRoot.children.size === 0) lines.push("└── (empty, ignored, or no matching files)");
  return lines.join("\n");
}

function resolveScope(root: string, requested: string | undefined): ResolvedTreeScope {
  try {
    const rootReal = realpathSync(root);
    const requestedPath = path.resolve(rootReal, requested?.trim() || ".");
    // Only the native variant returns on-disk letter case and long names, which discovery also reports.
    const candidateReal = realpathSync.native(requestedPath);
    const rootNative = realpathSync.native(root);
    const relative = path.relative(rootNative, candidateReal);

    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new McpediaError("The requested tree folder is outside the indexed project root.", {
        hint: `Use a relative path such as \`src\`, or an absolute path inside ${rootReal}.`,
      });
    }
    if (!statSync(candidateReal).isDirectory()) {
      throw new McpediaError(`The requested tree path is not a directory: ${requested ?? candidateReal}`);
    }

    return {
      rootPath: rootReal,
      relativePath: relative.split(path.sep).join("/"),
      linkedPath: pathBelowRoot(rootNative, requestedPath),
    };
  } catch (error) {
    if (error instanceof McpediaError) throw error;
    throw new McpediaError(`Could not open tree folder: ${requested ?? root}`, {
      hint: "Use an existing project-relative path or an absolute directory inside the indexed project root.",
      cause: toError(error),
    });
  }
}

/** Relative path below the nearest ancestor that is the root, however the root is spelled. */
function pathBelowRoot(rootNative: string, requestedPath: string): string | undefined {
  for (let folder = requestedPath; ; folder = path.dirname(folder)) {
    if (realpathSync.native(folder) === rootNative) return path.relative(folder, requestedPath);
    if (folder === path.dirname(folder)) return undefined;
  }
}

/** Find a folder among the discovered files and return it as discovery spells it. */
function findDiscoveredFolder(discovered: DiscoveredFile[], folder: string): string | undefined {
  for (const { relPath } of discovered) {
    // path.relative ignores letter case on Windows.
    const below = path.relative(folder, relPath);
    if (below && below !== ".." && !below.startsWith(`..${path.sep}`)) {
      return relPath.slice(0, -below.length - 1);
    }
  }
  return undefined;
}

function render(
  node: TreeNode,
  prefix: string,
  lines: string[],
  depth: number,
  maxDepth: number | undefined,
  currentAbsolutePath: string,
  showAbsolutePaths: boolean,
): void {
  if (maxDepth !== undefined && depth >= maxDepth) return;
  const entries = [...node.children.entries()].sort(([a, nodeA], [b, nodeB]) => {
    if (nodeA.isFile !== nodeB.isFile) return nodeA.isFile ? 1 : -1;
    return a.localeCompare(b);
  });

  entries.forEach(([name, child], index) => {
    const last = index === entries.length - 1;
    const childAbsolutePath = path.join(currentAbsolutePath, name);
    const displayName = showAbsolutePaths
      ? `${childAbsolutePath}${child.isFile ? "" : path.sep}`
      : `${name}${child.isFile ? "" : "/"}`;
    lines.push(`${prefix}${last ? "└── " : "├── "}${displayName}`);
    render(
      child,
      `${prefix}${last ? "    " : "│   "}`,
      lines,
      depth + 1,
      maxDepth,
      childAbsolutePath,
      showAbsolutePaths,
    );
  });
}
