import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { stringify } from "yaml";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { LanceStore } from "../dist/store/lance.js";

async function startServer(t, embedding = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-mcp-stdio-"));
  const paths = resolveRagPaths(root);
  fs.mkdirSync(paths.ragDir, { recursive: true });
  const config = configSchema.parse({
    embedding: { dimension: 3, maxRetries: 0, ...embedding },
    mcp: { name: "fixture" },
  });
  fs.writeFileSync(paths.configPath, stringify(config), "utf8");
  const store = await LanceStore.create(paths, config);
  await store.addRows([{
    id: "readme", text: "fixture", vector: [1, 0, 0], path: "README.md",
    language: "markdown", strategy: "text", symbol: "", startLine: 1, endLine: 1,
  }]);
  await store.finalizeIndexes(1);
  store.close();

  const child = spawn(process.execPath, [path.resolve("dist/index.js"), "mcp", root], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  const exited = once(child, "exit");
  t.after(async () => {
    child.kill();
    await exited;
    fs.rmSync(root, { recursive: true, force: true });
  });

  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  send({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mcpedia-test-client", version: "1.0.0" },
    },
  });
  await lines.next();
  send({ method: "notifications/initialized" });
  return { child, exited, lines, paths, send };
}

test("MCP tree tool error tells the client how to pick a valid folder", { timeout: 20_000 }, async (t) => {
  const { lines, send } = await startServer(t);

  send({ id: 2, method: "tools/call", params: { name: "fixture_tree", arguments: { folderPath: "../" } } });
  const { result } = JSON.parse((await lines.next()).value);

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /outside the indexed project root/);
  assert.match(result.content[0].text, /Use a relative path such as `src`/);
});

test("MCP search tool error tells the client to rebuild a missing index", { timeout: 20_000 }, async (t) => {
  const { lines, paths, send } = await startServer(t);
  fs.rmSync(path.join(paths.ragDir, "store.lance"), { recursive: true });

  send({ id: 2, method: "tools/call", params: { name: "fixture_search", arguments: { query: "anything" } } });
  const { result } = JSON.parse((await lines.next()).value);

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Run `mcpedia index`/);
});
