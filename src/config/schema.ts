import { DEFAULT_FILE_EXCLUDES } from "../files/defaultExcludes.js";
import { z } from "zod";

/** Treat YAML null/empty strings as an omitted optional string. */
const optionalString = z.preprocess(
  (value) => (value === null || value === "" ? undefined : value),
  z.string().min(1).optional(),
);

/** Treat YAML null/empty strings as an omitted optional URL. */
const optionalUrl = z.preprocess(
  (value) => (value === null || value === "" ? undefined : value),
  z.string().url().optional(),
);

/** Treat YAML null/empty strings as an omitted temperature. */
const optionalTemperature = z.preprocess(
  (value) => (value === null || value === "" ? undefined : value),
  z.number().min(0).max(2).optional(),
);

const commonSdkSchema = z.object({
  apiKey: optionalString,
  /** Optional official-SDK base URL override. */
  baseUrl: optionalUrl,
  timeoutMs: z.number().int().positive().default(120_000),
  maxRetries: z.number().int().min(0).max(10).default(3),
});

export const embeddingSchema = commonSdkSchema.extend({
  timeoutMs: z.number().int().positive().default(180_000),
  provider: z.enum(["ollama", "openai", "gemini"]).default("ollama"),
  model: z.string().min(1).default("qwen3-embedding:8b"),
  /** Fixed vector size used to create the LanceDB schema and validate SDK output. */
  dimension: z.number().int().positive().default(4096),
  batchSize: z.number().int().positive().default(8),
});

export const llmSchema = commonSdkSchema.extend({
  provider: z.enum(["ollama", "openai", "anthropic", "gemini"]).default("ollama"),
  model: z.string().min(1).default("gemma4:12b"),
  /** Unset: 0.2 for Ollama and Gemini, the model's own default for OpenAI. Never sent to Anthropic. */
  temperature: optionalTemperature,
  maxTokens: z.number().int().positive().default(8192),
});

export const filesSchema = z.object({
  include: z.array(z.string()).default(["**/*"]),
  exclude: z
    .array(z.string())
    .default([...DEFAULT_FILE_EXCLUDES]),
  extensions: z.array(z.string()).default([]), // empty = allow all text files; supported docs are always included unless excluded
  respectGitignore: z.boolean().default(true),
  followSymlinks: z.boolean().default(false),
  maxFileSizeBytes: z.number().int().positive().default(1_000_000),
  documentMaxFileSizeBytes: z.number().int().positive().default(50_000_000),
});

export const chunkingSchema = z
  .object({
    chunkSize: z.number().int().positive().default(2024), // tokens
    chunkOverlap: z.number().int().nonnegative().default(256), // tokens
    encoding: z.string().default("o200k_base"), // tiktoken encoding
    codeAware: z.boolean().default(true), // use tree-sitter when possible
    /** Empty means MCPedia's built-in recursive separator list. */
    separators: z.array(z.string()).default([]),
    /** Exact relative path, basename, or extension -> canonical grammar name. */
    languageOverrides: z.record(z.string(), z.string()).default({}),
  })
  .refine((value) => value.chunkOverlap < value.chunkSize, {
    message: "chunkOverlap must be smaller than chunkSize.",
    path: ["chunkOverlap"],
  });

export const searchSchema = z.object({
  topK: z.number().int().positive().default(8),
  overfetch: z.number().int().positive().default(4), // fetch topK*overfetch before rerank
  createVectorIndexThreshold: z.number().int().positive().default(256),
});

export const mcpSchema = z.object({
  /** Stable protocol identifier advertised during MCP initialization. */
  name: z.string().trim().min(1).default("mcpedia"),
  /** Human-readable label clients may display for this particular project server. */
  title: optionalString,
  /** Short description advertised as part of MCP server metadata. */
  description: optionalString,
  /** Model-facing guidance sent in the MCP initialize response. */
  instructions: optionalString,
  /** Prefix tool names so traces remain distinguishable across many MCP servers. */
  namespaceTools: z.boolean().default(true),
  /** `auto` derives the prefix from mcp.name; otherwise use this explicit prefix. */
  toolNamePrefix: z.string().trim().min(1).default("auto"),
  tools: z
    .object({ search: z.boolean().default(true), tree: z.boolean().default(true) })
    .default({ search: true, tree: true }),
  maxResults: z.number().int().positive().default(10),
});

export const storeSchema = z.object({
  path: z.string().default("store.lance"), // relative to .rag
  tableName: z.string().default("chunks"),
});

export const configSchema = z.object({
  embedding: embeddingSchema.default(embeddingSchema.parse({})),
  llm: llmSchema.default(llmSchema.parse({})),
  files: filesSchema.default(filesSchema.parse({})),
  chunking: chunkingSchema.default(chunkingSchema.parse({})),
  search: searchSchema.default(searchSchema.parse({})),
  mcp: mcpSchema.default(mcpSchema.parse({})),
  store: storeSchema.default(storeSchema.parse({})),
});

export type Config = z.infer<typeof configSchema>;
export type EmbeddingConfig = z.infer<typeof embeddingSchema>;
export type LlmConfig = z.infer<typeof llmSchema>;
export type FilesConfig = z.infer<typeof filesSchema>;
export type ChunkingConfig = z.infer<typeof chunkingSchema>;
export type SearchConfig = z.infer<typeof searchSchema>;
export type McpConfig = z.infer<typeof mcpSchema>;
export type StoreConfig = z.infer<typeof storeSchema>;
