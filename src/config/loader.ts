import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { configSchema, type Config, type EmbeddingConfig, type LlmConfig } from "./schema.js";
import { createDefaultConfigYaml } from "./defaults.js";
import { McpediaError, toError } from "../core/errors.js";
import type { RagPaths } from "../core/paths.js";
import { logger } from "../core/logger.js";

export function writeDefaultConfig(paths: RagPaths): void {
  mkdirSync(paths.ragDir, { recursive: true });
  if (existsSync(paths.configPath)) {
    throw new McpediaError(`${paths.configPath} already exists.`, {
      hint: "Delete it first if you want to regenerate, or edit it in place.",
    });
  }
  writeFileSync(paths.configPath, createDefaultConfigYaml(paths.root), "utf8");
}

export function loadConfig(paths: RagPaths): Config {
  let raw: unknown;
  try {
    raw = parse(readFileSync(paths.configPath, "utf8")) ?? {};
  } catch (e) {
    throw new McpediaError(`Failed to read/parse ${paths.configPath}.`, {
      hint: "Ensure the file is valid YAML.",
      cause: toError(e),
    });
  }

  migrateLegacyConfig(raw);

  const result = configSchema.safeParse(raw);
  if (!result.success) {
    const issues = z.prettifyError(result.error);
    throw new McpediaError(`Invalid configuration in ${paths.configPath}.`, {
      hint: `Fix these fields:\n${issues}`,
    });
  }

  const cfg = result.data;
  applyEmbeddingEnvironment(cfg.embedding);
  applyLlmEnvironment(cfg.llm);
  return cfg;
}

/** Keep older YAML working while removing confusing or unsafe public settings. */
function migrateLegacyConfig(raw: unknown): void {
  if (!isRecord(raw)) return;
  for (const sectionName of ["embedding", "llm"] as const) {
    const section = raw[sectionName];
    if (!isRecord(section) || !("endpoint" in section)) continue;
    if (!("baseUrl" in section) || section.baseUrl === null || section.baseUrl === "") {
      section.baseUrl = section.endpoint;
    }
    delete section.endpoint;
    logger.warn(`Configuration field ${sectionName}.endpoint is deprecated; use ${sectionName}.baseUrl.`);
  }

  const search = raw.search;
  if (isRecord(search) && "ftsColumn" in search) {
    delete search.ftsColumn;
    logger.warn('Configuration field search.ftsColumn was removed; MCPedia always indexes the internal "text" column.');
  }

  const mcp = raw.mcp;
  if (isRecord(mcp) && "version" in mcp) {
    delete mcp.version;
    logger.warn("Configuration field mcp.version was removed; MCPedia advertises its application version automatically.");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function applyEmbeddingEnvironment(cfg: EmbeddingConfig): void {
  cfg.apiKey ??= apiKeyFor(cfg.provider);
  cfg.baseUrl ??= baseUrlFor(cfg.provider);
}

function applyLlmEnvironment(cfg: LlmConfig): void {
  cfg.apiKey ??= apiKeyFor(cfg.provider);
  cfg.baseUrl ??= baseUrlFor(cfg.provider);
}

/** A variable that is set but blank counts as unset. */
function env(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

function apiKeyFor(provider: EmbeddingConfig["provider"] | LlmConfig["provider"]): string | undefined {
  switch (provider) {
    case "openai":
      return env("OPENAI_API_KEY");
    case "anthropic":
      return env("ANTHROPIC_API_KEY");
    case "gemini":
      return env("GEMINI_API_KEY") ?? env("GOOGLE_API_KEY");
    case "ollama":
      return env("OLLAMA_API_KEY");
  }
}

function baseUrlFor(provider: EmbeddingConfig["provider"] | LlmConfig["provider"]): string | undefined {
  switch (provider) {
    case "openai":
      return env("OPENAI_BASE_URL");
    case "anthropic":
      return env("ANTHROPIC_BASE_URL");
    case "gemini":
      return env("GEMINI_BASE_URL");
    case "ollama":
      return env("OLLAMA_HOST");
  }
}
