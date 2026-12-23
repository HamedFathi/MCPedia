import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { loadConfig } from "../dist/config/loader.js";
import { createChatProvider } from "../dist/providers/llm.js";

function makePaths(configText) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-config-env-"));
  const ragDir = path.join(root, ".rag");
  fs.mkdirSync(ragDir);
  const configPath = path.join(ragDir, "config.yaml");
  fs.writeFileSync(configPath, configText);
  return {
    root,
    ragDir,
    configPath,
    storeDir: (relative) => path.join(ragDir, relative),
  };
}

function withEnv(values, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("null YAML apiKey and baseUrl values fall back to provider environment variables", () => {
  withEnv(
    {
      OPENAI_API_KEY: "env-openai-key",
      OPENAI_BASE_URL: "https://env.example/v1",
      ANTHROPIC_API_KEY: "env-anthropic-key",
    },
    () => {
      const paths = makePaths(`
embedding:
  provider: openai
  apiKey: null
  baseUrl: null
llm:
  provider: anthropic
  apiKey: null
  baseUrl: null
`);
      const config = loadConfig(paths);
      assert.equal(config.embedding.apiKey, "env-openai-key");
      assert.equal(config.embedding.baseUrl, "https://env.example/v1");
      assert.equal(config.llm.apiKey, "env-anthropic-key");
    },
  );
});

test("non-null YAML apiKey and baseUrl values take priority over environment variables", () => {
  withEnv(
    {
      OPENAI_API_KEY: "env-openai-key",
      OPENAI_BASE_URL: "https://env.example/v1",
    },
    () => {
      const paths = makePaths(`
embedding:
  provider: openai
  apiKey: yaml-openai-key
  baseUrl: https://yaml.example/v1
`);
      const config = loadConfig(paths);
      assert.equal(config.embedding.apiKey, "yaml-openai-key");
      assert.equal(config.embedding.baseUrl, "https://yaml.example/v1");
    },
  );
});

async function sentGeminiRequest(environment) {
  const paths = makePaths(`
llm:
  provider: gemini
  model: test-model
  apiKey: null
  baseUrl: null
  maxRetries: 0
`);
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request);
    return Response.json({
      candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP", index: 0 }],
    });
  };
  try {
    const config = withEnv(environment, () => loadConfig(paths));
    await createChatProvider(config.llm).complete([{ role: "user", content: "Question" }]);
    return requests[0];
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(paths.root, { recursive: true, force: true });
  }
}

test("Gemini uses GOOGLE_API_KEY when GEMINI_API_KEY is set but empty", async () => {
  const request = await sentGeminiRequest({
    GEMINI_API_KEY: "",
    GOOGLE_API_KEY: "google-test-key",
    GEMINI_BASE_URL: "https://gateway.example",
  });
  assert.equal(request.headers.get("x-goog-api-key"), "google-test-key");
});

test("Gemini uses its default base URL when GEMINI_BASE_URL is set but empty", async () => {
  const request = await sentGeminiRequest({
    GEMINI_API_KEY: "gemini-test-key",
    GOOGLE_API_KEY: undefined,
    GEMINI_BASE_URL: "",
  });
  assert.equal(new URL(request.url).origin, "https://generativelanguage.googleapis.com");
});
