import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { runIndex } from "../dist/rag/indexer.js";
import { runSearch } from "../dist/rag/searcher.js";

async function startEmbeddingServer() {
  const state = { available: true };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    res.setHeader("content-type", "application/json");
    if (!state.available) {
      res.statusCode = 401;
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const { input } = JSON.parse(body);
    res.end(JSON.stringify({ model: "test", embeddings: input.map((text) => [text.length, 1, 2]) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    state,
    root: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("a rebuild that fails while embedding keeps the previous index searchable", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-index-"));
  const provider = await startEmbeddingServer();
  try {
    writeFileSync(path.join(root, "alpha.txt"), "alpha apples");
    writeFileSync(path.join(root, "bravo.txt"), "bravo bananas");
    const paths = resolveRagPaths(root);
    const cfg = configSchema.parse({
      embedding: { provider: "ollama", model: "test", baseUrl: provider.root, dimension: 3, maxRetries: 0 },
    });
    const indexedPaths = async () =>
      (await runSearch(paths, cfg, "alpha", 10)).map((hit) => hit.path).sort();

    await runIndex(paths, cfg);
    assert.deepEqual(await indexedPaths(), ["alpha.txt", "bravo.txt"], "initial index is searchable");

    provider.state.available = false;
    await assert.rejects(runIndex(paths, cfg), /embedding failed/);
    provider.state.available = true;

    assert.deepEqual(await indexedPaths(), ["alpha.txt", "bravo.txt"], "previous index survives");
  } finally {
    await provider.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("a rebuild killed while embedding keeps the previous index and the next rebuild removes its data", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-index-"));
  let requests = 0;
  let hangFrom = Infinity;
  let reportHang;
  const hanging = new Promise((resolve) => { reportHang = resolve; });
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (++requests >= hangFrom) return reportHang();
    const { input } = JSON.parse(body);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ model: "test", embeddings: input.map((text) => [text.length, 1, 2]) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const paths = resolveRagPaths(root);
    const settings = {
      embedding: {
        provider: "ollama", model: "test", baseUrl: `http://127.0.0.1:${server.address().port}`, dimension: 3, maxRetries: 0,
      },
    };
    const cfg = configSchema.parse(settings);
    mkdirSync(paths.ragDir);
    writeFileSync(paths.configPath, JSON.stringify(settings));
    writeFileSync(path.join(root, "alpha.txt"), "alpha apples");
    writeFileSync(path.join(root, "bravo.txt"), "bravo bananas");
    const indexedTexts = async () => (await runSearch(paths, cfg, "alpha", 10)).map((hit) => hit.text).sort();
    const dataFiles = () =>
      readdirSync(path.join(paths.storeDir(cfg.store.path), `${cfg.store.tableName}.lance`, "data")).length;

    await runIndex(paths, cfg);
    writeFileSync(path.join(root, "alpha.txt"), "alpha avocados");

    hangFrom = requests + 2; // the first file is stored, the second never gets its vectors
    const child = spawn(process.execPath, [fileURLToPath(new URL("../dist/index.js", import.meta.url)), "index"], {
      cwd: root,
      env: { ...process.env, MCPEDIA_ROOT: "" },
      stdio: "ignore",
    });
    const exited = once(child, "exit");
    await Promise.race([hanging, exited]);
    assert.equal(child.exitCode, null, "the rebuild is still embedding");
    child.kill("SIGKILL");
    await exited;
    hangFrom = Infinity;

    assert.deepEqual(await indexedTexts(), ["alpha apples", "bravo bananas"], "previous index survives");
    assert.equal(dataFiles(), 3, "two previous files and one from the killed run");

    await runIndex(paths, cfg);
    assert.deepEqual(await indexedTexts(), ["alpha avocados", "bravo bananas"], "new index is published");
    assert.equal(dataFiles(), 4, "two previous and two new files");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
