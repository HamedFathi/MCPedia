import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { stringify } from "yaml";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { createEmbeddingProvider } from "../dist/providers/embeddings.js";
import { createChatProvider } from "../dist/providers/llm.js";
import { LanceStore } from "../dist/store/lance.js";

test("MCP search keeps stdout pure JSON-RPC when the Ollama endpoint returns a non-JSON error", async () => {
  const gateway = http.createServer((req, res) => {
    req.resume();
    res.writeHead(502, { "content-type": "text/html" });
    res.end("<h1>Bad Gateway</h1>");
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-mcp-search-failure-"));
  let child;

  try {
    const paths = resolveRagPaths(root);
    fs.mkdirSync(paths.ragDir, { recursive: true });
    const config = configSchema.parse({
      embedding: {
        dimension: 3,
        maxRetries: 0,
        baseUrl: `http://127.0.0.1:${gateway.address().port}`,
      },
      mcp: { namespaceTools: false },
    });
    fs.writeFileSync(paths.configPath, stringify(config), "utf8");
    const store = await LanceStore.create(paths, config);
    await store.addRows([{
      id: "readme", text: "fixture", vector: [1, 0, 0], path: "README.md",
      language: "markdown", strategy: "text", symbol: "", startLine: 1, endLine: 1,
    }]);
    await store.finalizeIndexes(1);
    store.close();

    child = spawn(process.execPath, [path.resolve("dist/index.js"), "mcp", root], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const killTimer = setTimeout(() => child.kill(), 20_000);
    const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    send({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      },
    });

    const nonProtocolLines = [];
    let searchResponse;
    for await (const line of readline.createInterface({ input: child.stdout })) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        nonProtocolLines.push(line);
        continue;
      }
      if (message.id === 1) {
        send({ method: "notifications/initialized" });
        send({ id: 2, method: "tools/call", params: { name: "search", arguments: { query: "auth" } } });
      }
      if (message.id === 2) {
        searchResponse = message;
        break;
      }
    }
    clearTimeout(killTimer);

    assert.match(JSON.stringify(searchResponse), /Ollama embedding failed/);
    assert.deepEqual(nonProtocolLines, []);
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
    }
    gateway.closeAllConnections();
    await new Promise((resolve) => gateway.close(resolve));
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("Ollama HTTP errors keep their message and write nothing to stdout", async (t) => {
  let reply;
  const server = http.createServer((req, res) => {
    req.resume();
    res.writeHead(reply.status, { "content-type": reply.type });
    res.end(reply.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const log = t.mock.method(console, "log", () => {});
  const cfg = {
    provider: "ollama",
    model: "test",
    timeoutMs: 2000,
    maxRetries: 0,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };

  try {
    for (const [status, type, body, expected] of [
      [404, "application/json", '{"error":"model not found"}', /failed: model not found$/],
      [502, "text/html", "<h1>Bad Gateway</h1>", /failed: <h1>Bad Gateway<\/h1>$/],
      [502, "application/json", "not json", /failed: not json$/],
      [503, "text/plain", "", /failed: Error 503: Service Unavailable$/],
    ]) {
      reply = { status, type, body };
      await assert.rejects(
        createChatProvider({ ...cfg, maxTokens: 32 }).complete([{ role: "user", content: "Question" }]),
        expected,
      );
      await assert.rejects(
        createEmbeddingProvider({ ...cfg, dimension: 3, batchSize: 1 }).embed(["x"]),
        expected,
      );
    }
    assert.equal(log.mock.callCount(), 0);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
