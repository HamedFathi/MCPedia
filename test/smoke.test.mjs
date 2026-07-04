import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { RecursiveTextSplitter } from "../dist/chunking/recursiveTextSplitter.js";
import { Tokenizer } from "../dist/chunking/tokenizer.js";
import { configSchema } from "../dist/config/schema.js";
import { APP_VERSION } from "../dist/core/version.js";

test("configuration defaults are complete", () => {
  const config = configSchema.parse({});
  assert.equal(config.embedding.provider, "ollama");
  assert.equal(config.llm.provider, "ollama");
  assert.equal(APP_VERSION, "0.2.20");
  assert.equal(config.chunking.chunkSize, 2024);
  assert.equal(config.chunking.chunkOverlap, 256);
  assert.equal(config.llm.model, "gemma4:12b");
  assert.equal(config.llm.maxTokens, 8192);
  assert.equal(config.llm.maxRetries, 3);
  assert.equal(config.embedding.maxRetries, 3);
  assert.equal(config.mcp.namespaceTools, true);
  assert.equal(config.mcp.toolNamePrefix, "auto");
  assert.equal(config.mcp.tools.search, true);
});

test("recursive splitter respects the configured token ceiling", () => {
  const tokenizer = new Tokenizer("o200k_base");
  try {
    const splitter = new RecursiveTextSplitter(tokenizer, {
      chunkSize: 24,
      chunkOverlap: 4,
    });
    const chunks = splitter.split(
      "# Authentication\n\nJWT validation happens in middleware. ".repeat(20),
    );
    assert.ok(chunks.length > 1);
    for (const chunk of chunks) {
      assert.ok(tokenizer.count(chunk) <= 24, `oversized chunk: ${tokenizer.count(chunk)}`);
    }
  } finally {
    tokenizer.free();
  }
});

test("LanceDB hybrid search returns the relevant row without scoring projection warnings", () => {
  const result = spawnSync(process.execPath, ["test/lance-smoke-child.mjs"], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 30_000,
  });

  assert.equal(
    result.status,
    0,
    `LanceDB smoke test failed.\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.doesNotMatch(
    result.stderr,
    /scoring_autoprojection|specified output columns but did not include `_score`|specified output columns but did not include `_distance`/i,
  );
});
