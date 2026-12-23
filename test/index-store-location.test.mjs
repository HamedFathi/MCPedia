import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { runIndex } from "../dist/rag/indexer.js";
import { runSearch } from "../dist/rag/searcher.js";

async function startEmbeddingServer() {
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("content-type", "application/json");
    const { input } = JSON.parse(body);
    res.end(JSON.stringify({ model: "test", embeddings: input.map((text) => [text.length, 1, 2]) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    root: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("a rebuild never indexes the files of a store configured outside .rag", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-index-"));
  const provider = await startEmbeddingServer();
  try {
    writeFileSync(path.join(root, "alpha.txt"), "alpha apples");
    writeFileSync(path.join(root, "bravo.txt"), "bravo bananas");
    const paths = resolveRagPaths(root);
    const cfg = configSchema.parse({
      embedding: { provider: "ollama", model: "test", baseUrl: provider.root, dimension: 3, maxRetries: 0 },
      store: { path: "../search-index" },
    });

    await runIndex(paths, cfg);
    await runIndex(paths, cfg);

    const hits = await runSearch(paths, cfg, "alpha", 50);
    const storeFiles = hits.map((hit) => hit.path).filter((file) => file.startsWith("search-index/"));
    assert.equal(storeFiles.length, 0, "store files returned as search results");
  } finally {
    await provider.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("a store in the project root hides its table but not the project files", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-index-"));
  const provider = await startEmbeddingServer();
  try {
    writeFileSync(path.join(root, "alpha.txt"), "alpha apples");
    const paths = resolveRagPaths(root);
    const cfg = configSchema.parse({
      embedding: { provider: "ollama", model: "test", baseUrl: provider.root, dimension: 3, maxRetries: 0 },
      store: { path: ".." },
    });

    await runIndex(paths, cfg);
    await runIndex(paths, cfg);

    assert.deepEqual((await runSearch(paths, cfg, "alpha", 50)).map((hit) => hit.path), ["alpha.txt"]);
  } finally {
    await provider.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("project files that share a folder with the store stay in the index", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-index-"));
  const provider = await startEmbeddingServer();
  try {
    mkdirSync(path.join(root, "docs"));
    writeFileSync(path.join(root, "alpha.txt"), "alpha apples");
    writeFileSync(path.join(root, "docs", "bravo.txt"), "bravo bananas");
    const paths = resolveRagPaths(root);
    const cfg = configSchema.parse({
      embedding: { provider: "ollama", model: "test", baseUrl: provider.root, dimension: 3, maxRetries: 0 },
      store: { path: "../docs" },
    });

    await runIndex(paths, cfg);
    await runIndex(paths, cfg);

    const found = (await runSearch(paths, cfg, "alpha", 50)).map((hit) => hit.path).sort();
    assert.deepEqual(found, ["alpha.txt", "docs/bravo.txt"]);
  } finally {
    await provider.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
