import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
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
  return { child, exited, lines, send };
}

test("MCP server exits after the client disconnects while a search is waiting for embeddings", { timeout: 30_000 }, async (t) => {
  // Accepts the embedding request and never answers, like a stalled model load.
  const provider = http.createServer();
  const requested = once(provider, "request");
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  t.after(() => {
    provider.closeAllConnections();
    provider.close();
  });
  const { child, exited, send } = await startServer(t, {
    baseUrl: `http://127.0.0.1:${provider.address().port}`,
  });

  send({ id: 2, method: "tools/call", params: { name: "fixture_search", arguments: { query: "anything" } } });
  await requested;
  child.stdin.end();

  const outcome = await Promise.race([
    exited.then(() => "exited"),
    new Promise((resolve) => setTimeout(resolve, 8_000, "still running")),
  ]);
  assert.equal(outcome, "exited");
});

test("MCP server finishes the response being written when the client closes stdin", { timeout: 60_000 }, async (t) => {
  const { child, exited, lines, send } = await startServer(t);
  const root = child.spawnargs.at(-1);
  // Together the names exceed any pipe buffer, so the response is still being written when stdin closes.
  for (let i = 0; i < 2_000; i++) fs.writeFileSync(path.join(root, `${"f".repeat(100)}${i}.md`), "x");

  child.stdout.once("data", () => {
    child.stdout.pause();
    child.stdin.end();
    setTimeout(() => child.stdout.resume(), 1_000);
  });
  send({ id: 2, method: "tools/call", params: { name: "fixture_tree", arguments: { showAbsolutePaths: true } } });

  const { result } = JSON.parse((await lines.next()).value);
  assert.match(result.content[0].text, /f1999\.md/);
  assert.deepEqual(await exited, [0, null]);
});
