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

test("search rejects a --top-k value that is not a positive integer", async () => {
  const files = Array.from({ length: 5 }, (_, i) => [`note${i}.txt`, `alpha note number ${i}\n`]);
  await withIndexedProject(files, async (root) => {
    const valid = await runCli(["search", "alpha", "--top-k", "2"], root);
    assert.equal(valid.code, 0, valid.stderr);
    assert.equal(valid.stdout.match(/^#\d+ /gm)?.length, 2);

    for (const value of ["-1", "1.5", "0", "5abc"]) {
      const result = await runCli(["search", "alpha", "--top-k", value], root);
      assert.equal(result.stdout, "", `--top-k ${value} must not print results`);
      assert.equal(result.code, 1, `--top-k ${value} must fail`);
      assert.match(result.stderr, /top-k/, `--top-k ${value} must name the invalid option`);
    }
  });
});
