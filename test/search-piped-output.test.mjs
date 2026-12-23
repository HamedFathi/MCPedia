import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../dist/index.js", import.meta.url));

function runCli(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, NO_COLOR: "1" } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

async function withIndexedProject(files, callback) {
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const inputs = [JSON.parse(body).input].flat();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ model: "test", embeddings: inputs.map(() => [1, 2, 3]) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-search-"));
  try {
    mkdirSync(path.join(root, ".rag"));
    writeFileSync(
      path.join(root, ".rag", "config.yaml"),
      `embedding:\n  baseUrl: http://127.0.0.1:${server.address().port}\n  model: test\n  dimension: 3\n`,
    );
    for (const [name, text] of files) writeFileSync(path.join(root, name), text);
    const indexed = await runCli(["index"], root);
    assert.equal(indexed.code, 0, indexed.stderr);
    await callback(root);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test("search does not crash when the reader closes the output pipe early", async () => {
  const files = Array.from({ length: 60 }, (_, i) => [`note${i}.txt`, `alpha note number ${i}\n`.repeat(400)]);
  await withIndexedProject(files, async (root) => {
    const stderr = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [CLI, "search", "alpha", "--top-k", "60"], { cwd: root });
      let text = "";
      let received = false;
      child.stdout.once("data", () => {
        received = true;
        child.stdout.destroy();
      });
      child.stderr.on("data", (chunk) => (text += chunk));
      child.on("error", reject);
      child.on("close", () => (received ? resolve(text) : reject(new Error(`no results: ${text}`))));
    });
    assert.doesNotMatch(stderr, /Unhandled 'error' event/);
  });
});
