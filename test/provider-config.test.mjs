import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { configSchema } from "../dist/config/schema.js";
import { createEmbeddingProvider } from "../dist/providers/embeddings.js";
import { createChatProvider } from "../dist/providers/llm.js";

const baseEmbedding = {
  model: "test-model",
  dimension: 3,
  batchSize: 2,
  timeoutMs: 1000,
  maxRetries: 0,
};

const baseLlm = {
  model: "test-model",
  maxTokens: 32,
  temperature: 0.2,
  timeoutMs: 1000,
  maxRetries: 0,
};

test("embedding provider list contains only providers with native embedding support", () => {
  for (const provider of ["ollama", "openai", "gemini"]) {
    assert.equal(configSchema.safeParse({ embedding: { provider } }).success, true);
  }
  assert.equal(configSchema.safeParse({ embedding: { provider: "anthropic" } }).success, false);
});

test("ask supports all four official SDK providers", () => {
  for (const provider of ["ollama", "openai", "anthropic", "gemini"]) {
    assert.equal(configSchema.safeParse({ llm: { provider } }).success, true);
  }
});

test("cloud SDK providers fail early with actionable missing-key errors", () => {
  assert.throws(
    () => createEmbeddingProvider({ ...baseEmbedding, provider: "openai" }),
    /OpenAI requires an API key/,
  );
  assert.throws(
    () => createEmbeddingProvider({ ...baseEmbedding, provider: "gemini" }),
    /Gemini requires an API key/,
  );
  assert.throws(
    () => createChatProvider({ ...baseLlm, provider: "anthropic" }),
    /Anthropic requires an API key/,
  );
});

test("provider implementation contains no direct fetch calls", () => {
  const embeddings = fs.readFileSync("src/providers/embeddings.ts", "utf8");
  const llm = fs.readFileSync("src/providers/llm.ts", "utf8");
  assert.equal(/\bfetch\s*\(/.test(embeddings), false);
  assert.equal(/\bfetch\s*\(/.test(llm), false);
});
