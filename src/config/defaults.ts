import { DEFAULT_FILE_EXCLUDE_GROUPS } from "../files/defaultExcludes.js";

export interface DefaultProjectIdentity {
  protocolName: string;
  title: string;
  description: string;
  instructions: string;
}

/**
 * Return intentionally generic identity values.
 *
 * MCPedia writes neutral placeholders so the generated YAML is reusable and
 * easy to understand. Users should customize these four values for every
 * repository they register as an MCP server.
 */
export function createDefaultProjectIdentity(_root: string): DefaultProjectIdentity {
  return {
    protocolName: "my-knowledge-base",
    title: "MyKnowledgeBase",
    description: "Search and inspect this project's indexed code and documentation.",
    instructions:
      "Use this server only for questions about this project. Use search for indexed code or documentation and tree for the live repository structure. Keep these results separate from other connected project servers.",
  };
}

/**
 * Render the one complete public configuration written by `mcpedia init`.
 * Every supported user-facing option is visible here. Comments explain the
 * default and include a practical example for non-obvious values.
 */
export function createDefaultConfigYaml(root: string): string {
  const identity = createDefaultProjectIdentity(root);
  return `# MCPedia configuration
# This is the complete public configuration: no supported user option is hidden in another file.
# YAML values take priority. When apiKey/baseUrl is null, MCPedia checks the matching environment variable.
# Never commit real API keys. Prefer environment variables for shared or public repositories.

embedding:
  provider: ollama            # Options: ollama | openai | gemini. Example cloud provider: openai.
  model: qwen3-embedding:8b  # Accuracy-first local default. Install with: ollama pull qwen3-embedding:8b.
  dimension: 4096             # Qwen3 8B full vector size. Must exactly match the model output.
  baseUrl: http://localhost:11434 # YAML value wins. Set null to use OLLAMA_HOST/provider default. Example gateway: "https://gateway.example/v1".
  # API key resolution: a non-null YAML value wins; null reads the provider environment variable.
  # Environment variables: OLLAMA_API_KEY | OPENAI_API_KEY | GEMINI_API_KEY (or GOOGLE_API_KEY).
  # Inline example (do not commit): apiKey: "sk-your-key-here"
  apiKey: null
  batchSize: 8                # Accuracy-first 8B model default. Example for low memory: 2 or 4.
  timeoutMs: 180000           # Embedding timeout in milliseconds. Example for CPU-only systems: 300000.
  maxRetries: 3               # Retry transient failures. Example to disable retries: 0. Allowed range: 0..10.

llm:
  provider: ollama            # Options: ollama | openai | anthropic | gemini. Example cloud provider: anthropic.
  model: gemma4:12b           # Default local answer model. Install with: ollama pull gemma4:12b.
  baseUrl: http://localhost:11434 # YAML value wins. Set null to use provider env/default. Example proxy: "https://gateway.example/v1".
  # API key resolution: a non-null YAML value wins; null reads the provider environment variable.
  # Environment variables: OLLAMA_API_KEY | OPENAI_API_KEY | ANTHROPIC_API_KEY | GEMINI_API_KEY (or GOOGLE_API_KEY).
  # Inline example (do not commit): apiKey: "sk-your-key-here"
  apiKey: null
  temperature: null           # null = 0.2 for Ollama and Gemini, the model's own default for OpenAI. 0.0 is focused; 0.7 is more creative. Allowed range: 0..2. Never sent to Anthropic, whose API no longer accepts it.
  maxTokens: 8192             # Maximum generated answer tokens. Example for shorter answers: 2048.
  timeoutMs: 120000           # Request timeout in milliseconds. Example for a slow local model: 300000.
  maxRetries: 3               # Retry transient failures. Example to disable retries: 0. Allowed range: 0..10.

files:
  include:                    # Project-relative glob patterns. Example source/docs only: ["src/**/*", "docs/**/*.md", "README.md"].
    - "**/*"                  # Default: consider every file below the project root.
  exclude:                    # Recommended low-signal/generated/secret paths. Remove a pattern when its content matters.
${renderDefaultExcludeYaml()}
  extensions: []              # [] = all detected text files plus supported documents. Example: [".cs", ".md", ".pdf", ".docx"].
                               # Supported documents are included even with a code/text allow-list; use exclude to opt out.
  respectGitignore: true      # true follows nested .gitignore files. Example false also indexes Git-ignored files.
  followSymlinks: false       # Example true follows linked files; use carefully to avoid cycles/outside content.
  maxFileSizeBytes: 1000000   # Skip larger non-document files. 1000000 is about 1 MB.
  documentMaxFileSizeBytes: 50000000 # Skip larger PDF/Office files. 50000000 is about 50 MB.

chunking:
  chunkSize: 2024             # Target maximum tokens per chunk. Example for smaller, precise chunks: 1024.
  chunkOverlap: 256           # Recursive-text overlap in tokens. Example: 128; must be below chunkSize.
  encoding: o200k_base        # Tiktoken encoding for counting/splitting. Example alternative: cl100k_base.
  codeAware: true             # true uses Tree-sitter for supported code; false forces recursive text splitting.

  # [] uses MCPedia's built-in semantic separator order.
  # A non-empty list REPLACES the built-in list. Copy this example when customization is needed:
  # separators:
  #   - "\\n## "             # Prefer level-2 Markdown headings.
  #   - "\\n### "            # Then level-3 headings.
  #   - "\\n\\n"             # Then paragraph boundaries.
  #   - "\\n"               # Then line boundaries.
  #   - ". "                  # Then sentence-like boundaries.
  #   - " "                   # Then word boundaries.
  #   - ""                    # Final character fallback; keep this last for guaranteed splitting.
  separators: []

  # {} enables automatic language detection from the language pack catalog.
  # Copy examples into this map for unusual files; exact path, basename, and extension keys are supported:
  # languageOverrides:
  #   ".foo": typescript      # Parse every .foo file as TypeScript.
  #   "SpecialFile": python   # Parse this exact basename as Python.
  #   "src/generated/Legacy.cs": text # Force recursive text splitting for one relative path.
  languageOverrides: {}

search:
  topK: 8                     # Final results returned by search/ask. Example for broader context: 12.
  overfetch: 4                # Candidates = topK × overfetch. Example: 8 × 4 = 32 before reranking.
  createVectorIndexThreshold: 256 # Create IVF-PQ at this chunk count. Example effectively disable: 1000000.

mcp:
  # Change these four values for every repository so clients, traces, and AI models can distinguish servers.
  name: ${yamlString(identity.protocolName)} # Stable unique protocol ID. Example: billing-api-knowledge.
  title: ${yamlString(identity.title)} # Human-readable client label. Example: Billing API Knowledge.
  description: ${yamlString(identity.description)} # State exactly which codebase/documents this server contains.
  instructions: ${yamlString(identity.instructions)} # Tell the AI when to use this server and not to mix repositories.
  namespaceTools: true        # true creates trace names such as my_knowledge_base_search.
  toolNamePrefix: auto        # auto uses mcp.name. Example explicit trace prefix: billing_backend.
  tools:
    search: true              # false hides the indexed hybrid-search tool.
    tree: true                # false hides the live directory-tree tool.
  maxResults: 10              # Default MCP search result count. Example for compact output: 5.

store:
  path: store.lance           # Path relative to .rag. Example alternate path: indexes/main.lance.
  tableName: chunks           # LanceDB table name. Example when maintaining another table: code_chunks.
`;
}

function renderDefaultExcludeYaml(): string {
  const lines: string[] = [];
  for (const [index, group] of DEFAULT_FILE_EXCLUDE_GROUPS.entries()) {
    if (index > 0) lines.push("");
    lines.push(`    # ${group.comment}`);
    for (const pattern of group.patterns) {
      lines.push(`    - ${JSON.stringify(pattern)}`);
    }
  }
  return lines.join("\n");
}

/** Generic export retained for code that imports the old constant. */
export const DEFAULT_CONFIG_YAML = createDefaultConfigYaml(process.cwd());

function yamlString(value: string): string {
  return JSON.stringify(value);
}
