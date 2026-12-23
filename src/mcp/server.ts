import { createHash } from "node:crypto";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import type { Config } from "../config/schema.js";
import type { RagPaths } from "../core/paths.js";
import { runSearch } from "../rag/searcher.js";
import { buildTree } from "../tree/tree.js";
import { LanceStore } from "../store/lance.js";
import { logger } from "../core/logger.js";
import { isMcpediaError, toError } from "../core/errors.js";
import { APP_VERSION } from "../core/version.js";

export interface McpPresentation {
  serverInfo: {
    name: string;
    title: string;
    description: string;
    version: string;
  };
  instructions: string;
  projectName: string;
  responseHeader: string;
  toolPrefix: string;
  toolNames: {
    search: string;
    tree: string;
  };
  /** Names of the tools that are actually registered. */
  enabledTools: string[];
}

/**
 * Resolve the identity advertised to MCP clients. Existing configurations that
 * only set `mcp.name` remain valid; project-aware display metadata is derived
 * from the current repository when optional fields are omitted.
 */
export function buildMcpPresentation(paths: RagPaths, cfg: Config): McpPresentation {
  const projectName = path.basename(paths.root) || "project";
  const title = cfg.mcp.title ?? `${projectName} Knowledge`;
  const description =
    cfg.mcp.description ??
    `Hybrid semantic search and directory navigation for the indexed ${projectName} project.`;
  const configuredPrefix = cfg.mcp.toolNamePrefix === "auto" ? cfg.mcp.name : cfg.mcp.toolNamePrefix;
  const toolPrefix = normalizeToolPrefix(configuredPrefix);
  const toolNames = cfg.mcp.namespaceTools
    ? { search: `${toolPrefix}_search`, tree: `${toolPrefix}_tree` }
    : { search: "search", tree: "tree" };
  const { search, tree } = cfg.mcp.tools;
  const enabledTools = [...(search ? [toolNames.search] : []), ...(tree ? [toolNames.tree] : [])];
  const toolList = enabledTools.map((name) => `"${name}"`).join(" and ");
  const toolUses = [
    ...(search ? [`${toolNames.search} for code or documentation content`] : []),
    ...(tree ? [`${toolNames.tree} for repository structure`] : []),
  ].join(" and ");
  const identityInstructions =
    `This MCP server is "${title}" with protocol ID "${cfg.mcp.name}". ` +
    (enabledTools.length
      ? `Its trace-visible ${enabledTools.length > 1 ? "tools are" : "tool is"} ${toolList}. `
      : "All of its tools are disabled in the configuration. ") +
    `It contains only the indexed files for the ${projectName} project. ` +
    (toolUses ? `Use ${toolUses}. ` : "") +
    "When several MCPedia servers are connected, do not mix this project's results with another repository.";
  const instructions = cfg.mcp.instructions
    ? `${cfg.mcp.instructions}\n\n${identityInstructions}`
    : identityInstructions;

  return {
    serverInfo: {
      name: cfg.mcp.name,
      title,
      description,
      version: APP_VERSION,
    },
    instructions,
    projectName,
    toolPrefix,
    toolNames,
    enabledTools,
    responseHeader:
      `Project: ${title}\n` +
      `MCP server ID: ${cfg.mcp.name}` +
      (cfg.mcp.namespaceTools ? `\nMCP tool prefix: ${toolPrefix}` : ""),
  };
}

/** Convert a configured server ID into a stable, trace-friendly MCP tool prefix. */
export function normalizeToolPrefix(value: string): string {
  const normalized = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 96);
  if (!/[^\x00-\x7F]/.test(value)) return normalized || "mcpedia";
  // Non-ASCII characters are not allowed in tool names, so a hash keeps names that differ only in them apart.
  // The short stem keeps the full tool name within the 64 characters some clients accept.
  const hash = createHash("sha256").update(value.trim()).digest("hex").slice(0, 8);
  return `${normalized.slice(0, 40) || "mcpedia"}_${hash}`;
}

/** The SDK sends only `message` to the client, so the hint has to be part of it. */
function rethrowWithHint(error: unknown): never {
  if (isMcpediaError(error) && error.hint) {
    throw new Error(`${error.message}\n${error.hint}`, { cause: error });
  }
  throw error;
}

/**
 * Each server is scoped to one directory's .rag, so many can be registered
 * side by side (e.g. per-repo in VS Code) without collision.
 */
export async function startMcpServer(paths: RagPaths, cfg: Config): Promise<void> {
  // Fail fast (to stderr) if this directory hasn't been indexed.
  const validationStore = await LanceStore.open(paths, cfg);
  validationStore.close();

  const presentation = buildMcpPresentation(paths, cfg);
  const server = new McpServer(presentation.serverInfo, {
    instructions: presentation.instructions,
  });

  if (cfg.mcp.tools.search) {
    server.registerTool(
      presentation.toolNames.search,
      {
        title: `Search ${presentation.serverInfo.title}`,
        description:
          `Hybrid vector + full-text search over ${presentation.serverInfo.title}. ` +
          `Trace name: "${presentation.toolNames.search}". ` +
          `MCP server: "${presentation.serverInfo.name}"; project: "${presentation.projectName}".`,
        inputSchema: z.object({
          query: z.string().describe("Natural-language or keyword query."),
          topK: z.number().int().positive().max(50).optional().describe("Maximum results."),
        }),
      },
      async ({ query, topK }) => {
        const hits = await runSearch(paths, cfg, query, topK ?? cfg.mcp.maxResults).catch(rethrowWithHint);
        const body = hits.length
          ? hits
              .map(
                (hit, index) =>
                  `#${index + 1} ${hit.path}:${hit.startLine}-${hit.endLine}` +
                  `${hit.symbol ? ` (${hit.symbol})` : ""} [score ${hit.score.toFixed(3)}]\n${hit.text}`,
              )
              .join("\n\n---\n\n")
          : "No matches.";
        return {
          content: [
            {
              type: "text",
              text: `${presentation.responseHeader}\nMCP tool: ${presentation.toolNames.search}\n\n${body}`,
            },
          ],
        };
      },
    );
  }

  if (cfg.mcp.tools.tree) {
    server.registerTool(
      presentation.toolNames.tree,
      {
        title: `Browse ${presentation.serverInfo.title} tree`,
        description:
          `Show a live directory tree for ${presentation.serverInfo.title}, honoring ignore rules. ` +
          `Trace name: "${presentation.toolNames.tree}". ` +
          `MCP server: "${presentation.serverInfo.name}"; project: "${presentation.projectName}". ` +
          "folderPath accepts a project-relative path or an absolute path inside the project. It defaults to the project root; maxDepth defaults to unlimited.",
        inputSchema: z.object({
          folderPath: z
            .string()
            .trim()
            .min(1)
            .optional()
            .describe("Project-relative or absolute folder inside the indexed project. Omit or use '.' for the project root."),
          maxDepth: z
            .number()
            .int()
            .nonnegative()
            .optional()
            .describe("Maximum levels below folderPath. Omit for unlimited depth."),
          showAbsolutePaths: z
            .boolean()
            .optional()
            .describe("When true, print the full absolute path for every tree entry."),
        }),
      },
      async ({ folderPath, maxDepth, showAbsolutePaths }) => {
        const tree = await buildTree(paths.root, cfg.files, {
          folderPath,
          maxDepth,
          showAbsolutePaths,
        }).catch(rethrowWithHint);
        return {
          content: [
            {
              type: "text",
              text: `${presentation.responseHeader}\nMCP tool: ${presentation.toolNames.tree}\n\n${tree}`,
            },
          ],
        };
      },
    );
  }

  // A pending search must not outlive the client; the empty write lets a response already being written finish.
  server.server.onclose = () => process.stdout.write("", () => process.exit(0));
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info(
    `MCP server "${presentation.serverInfo.title}" (${presentation.serverInfo.name}) ready on stdio for ${paths.root}; tools: ${presentation.enabledTools.join(", ") || "none"}`,
  );

  // Keep the process alive; log unexpected shutdowns to stderr.
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
  process.on("uncaughtException", (error) => logger.error(toError(error).message));
}
