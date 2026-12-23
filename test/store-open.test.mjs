import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { runIndex } from "../dist/rag/indexer.js";
import { LanceStore } from "../dist/store/lance.js";

test("opening the store reports an empty index when the first indexing run stored no chunks", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-store-open-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "notes.md"), "# Notes\n\nToken validation happens in the middleware.\n");

  const server = http.createServer((request, response) => {
    request.resume();
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "model not found" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));

  const paths = resolveRagPaths(root);
  const config = configSchema.parse({
    embedding: {
      provider: "ollama",
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      dimension: 3,
      maxRetries: 0,
    },
  });
  await assert.rejects(runIndex(paths, config), /model not found/);

  // Opening is the only "has this been indexed?" check the MCP server makes at startup.
  await assert.rejects(async () => {
    const store = await LanceStore.open(paths, config);
    store.close();
  }, /The index is empty or missing\./);
});
