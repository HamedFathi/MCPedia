import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";

import { createDefaultConfigYaml } from "../dist/config/defaults.js";
import { configSchema } from "../dist/config/schema.js";

test("generated config is complete, valid, example-driven, and intentionally generic", () => {
  const yaml = createDefaultConfigYaml(path.resolve("fixtures/DomainMind-main"));
  const raw = parse(yaml);
  const config = configSchema.parse(raw);

  assert.equal(config.embedding.model, "qwen3-embedding:8b");
  assert.equal(config.embedding.dimension, 4096);
  assert.equal(config.embedding.batchSize, 8);
  assert.equal(config.embedding.timeoutMs, 180000);
  assert.equal(config.llm.model, "gemma4:12b");
  assert.equal(config.llm.maxTokens, 8192);
  assert.equal(config.llm.maxRetries, 3);
  assert.equal(config.chunking.chunkSize, 2024);
  assert.equal(config.chunking.chunkOverlap, 256);
  assert.deepEqual(config.chunking.separators, []);
  assert.deepEqual(config.chunking.languageOverrides, {});
  assert.equal(config.embedding.apiKey, undefined);
  assert.equal(config.llm.apiKey, undefined);
  assert.equal(config.search.createVectorIndexThreshold, 256);
  assert.equal(config.files.maxFileSizeBytes, 1000000);
  assert.equal(config.files.documentMaxFileSizeBytes, 50000000);
  assert.equal(config.store.path, "store.lance");
  assert.equal(config.store.tableName, "chunks");
  for (const pattern of [
    "**/.gitignore",
    "**/.gitattributes",
    "**/.dockerignore",
    "**/package-lock.json",
    "**/pnpm-lock.yaml",
    "**/obj/**",
    "**/coverage/**",
    "**/*.map",
    "**/.env",
  ]) {
    assert.ok(config.files.exclude.includes(pattern), `missing recommended exclusion: ${pattern}`);
  }
  assert.equal(config.mcp.name, "my-knowledge-base");
  assert.equal(config.mcp.namespaceTools, true);
  assert.equal(config.mcp.toolNamePrefix, "auto");

  const publicPaths = [
    "embedding.provider", "embedding.model", "embedding.dimension", "embedding.baseUrl", "embedding.apiKey",
    "embedding.batchSize", "embedding.timeoutMs", "embedding.maxRetries",
    "llm.provider", "llm.model", "llm.baseUrl", "llm.apiKey", "llm.temperature", "llm.maxTokens",
    "llm.timeoutMs", "llm.maxRetries",
    "files.include", "files.exclude", "files.extensions", "files.respectGitignore", "files.followSymlinks",
    "files.maxFileSizeBytes", "files.documentMaxFileSizeBytes",
    "chunking.chunkSize", "chunking.chunkOverlap", "chunking.encoding", "chunking.codeAware",
    "chunking.separators", "chunking.languageOverrides",
    "search.topK", "search.overfetch", "search.createVectorIndexThreshold",
    "mcp.name", "mcp.title", "mcp.description", "mcp.instructions", "mcp.namespaceTools",
    "mcp.toolNamePrefix", "mcp.tools.search", "mcp.tools.tree", "mcp.maxResults",
    "store.path", "store.tableName",
  ];
  for (const dottedPath of publicPaths) {
    let current = raw;
    for (const part of dottedPath.split(".")) {
      assert.ok(current && Object.hasOwn(current, part), `generated YAML hides public option: ${dottedPath}`);
      current = current[part];
    }
  }

  for (const visibleOption of [
    "apiKey:",
    "encoding:",
    "separators:",
    "languageOverrides:",
    "createVectorIndexThreshold:",
    "store:",
  ]) {
    assert.equal(yaml.includes(visibleOption), true, `missing public option: ${visibleOption}`);
  }

  assert.match(yaml, /YAML values take priority/);
  assert.match(yaml, /OPENAI_API_KEY/);
  assert.match(yaml, /GEMINI_API_KEY/);
  assert.match(yaml, /A non-empty list REPLACES the built-in list/);
  assert.match(yaml, /- "\\n\\n"/);
  assert.match(yaml, /Final character fallback/);
  assert.match(yaml, /supported documents/);
  assert.match(yaml, /documentMaxFileSizeBytes/);
  assert.match(yaml, /Example: \["\.cs", "\.md", "\.pdf", "\.docx"\]/);
  assert.match(yaml, /Example explicit trace prefix: billing_backend/);
  assert.match(yaml, /low-signal ignore metadata/);
  assert.match(yaml, /Generated dependency lockfiles/);
  assert.match(yaml, /\.env\.example remains indexable/);

  // Removed internal/derived fields stay unavailable.
  assert.equal(yaml.includes("ftsColumn:"), false);
  assert.equal(/^\s*version:/m.test(yaml), false);
  assert.equal(yaml.includes("endpoint:"), false);
});
