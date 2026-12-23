import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import readline from "node:readline";
import { stringify } from "yaml";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { LanceStore } from "../dist/store/lance.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-mcp-handshake-"));
const paths = resolveRagPaths(root);
let child;
let store;

function send(message) {
  child.stdin.write(`${JSON.stringify(message)}\n`);
}

try {
  fs.mkdirSync(paths.ragDir, { recursive: true });
  fs.writeFileSync(path.join(root, "README.md"), "# DomainMind fixture\n", "utf8");

  const config = configSchema.parse({
    embedding: { dimension: 3 },
    search: { createVectorIndexThreshold: 10_000 },
    mcp: {
      name: "domainmindKnowledge",
      title: "DomainMind Knowledge",
      description: "Search the DomainMind fixture.",
      instructions: "Use this server only for DomainMind fixture questions.",
      tools: { search: false, tree: true },
    },
  });
  fs.writeFileSync(paths.configPath, stringify(config), "utf8");
  store = await LanceStore.create(paths, config);
  await store.addRows([{
    id: "readme", text: "DomainMind fixture", vector: [1, 0, 0], path: "README.md",
    language: "markdown", strategy: "text", symbol: "", startLine: 1, endLine: 1,
  }]);
  await store.finalizeIndexes(1);
  store.close();
  store = undefined;

  child = spawn(process.execPath, [path.resolve("dist/index.js"), "mcp", root], {
    cwd: os.tmpdir(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr.pipe(process.stderr);

  const lines = readline.createInterface({ input: child.stdout });
  const iterator = lines[Symbol.asyncIterator]();
  const nextMessage = async () => {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Timed out waiting for MCP stdio response.")), 10_000),
    );
    const next = await Promise.race([iterator.next(), timeout]);
    assert.equal(next.done, false);
    return JSON.parse(next.value);
  };

  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mcpedia-test-client", version: "1.0.0" },
    },
  });

  const initialized = await nextMessage();
  assert.equal(initialized.result.serverInfo.name, "domainmindKnowledge");
  assert.equal(initialized.result.serverInfo.title, "DomainMind Knowledge");
  assert.equal(initialized.result.serverInfo.description, "Search the DomainMind fixture.");
  assert.match(initialized.result.instructions, /^Use this server only for DomainMind fixture questions\./);
  assert.match(initialized.result.instructions, /domainmind_knowledge_tree/);

  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });

  const listed = await nextMessage();
  assert.equal(listed.result.tools.length, 1);
  assert.equal(listed.result.tools[0].name, "domainmind_knowledge_tree");
  assert.match(listed.result.tools[0].title, /DomainMind Knowledge/);
  assert.match(listed.result.tools[0].description, /domainmindKnowledge/);
  assert.ok(listed.result.tools[0].inputSchema.properties.showAbsolutePaths);

  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "domainmind_knowledge_tree",
      arguments: { folderPath: root, maxDepth: 2, showAbsolutePaths: true },
    },
  });

  const called = await nextMessage();
  assert.match(called.result.content[0].text, /^Project: DomainMind Knowledge/m);
  assert.match(called.result.content[0].text, /^MCP server ID: domainmindKnowledge/m);
  assert.match(called.result.content[0].text, /^MCP tool prefix: domainmind_knowledge/m);
  assert.match(called.result.content[0].text, /^MCP tool: domainmind_knowledge_tree/m);
  assert.match(called.result.content[0].text, new RegExp(`^Project root: ${escapeRegExp(fs.realpathSync(root))}$`, "m"));
  assert.match(called.result.content[0].text, new RegExp(escapeRegExp(path.join(fs.realpathSync(root), "README.md"))));

  process.exitCode = 0;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  child?.kill();
  store?.close();
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
