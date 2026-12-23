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

async function unusedPort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("verbose index reports the underlying cause of a failed provider call", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-verbose-"));
  try {
    mkdirSync(path.join(root, ".rag"));
    writeFileSync(path.join(root, "note.txt"), "alpha\n");
    writeFileSync(
      path.join(root, ".rag", "config.yaml"),
      `embedding:\n  baseUrl: http://127.0.0.1:${await unusedPort()}\n  dimension: 3\n  maxRetries: 0\n`,
    );
    const result = await runCli(["--verbose", "index"], root);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Ollama embedding failed/);
    assert.match(result.stderr, /ECONNREFUSED/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("verbose causes do not reveal credentials from URLs, headers, or config.yaml", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-verbose-"));
  const configPath = path.join(root, ".rag", "config.yaml");
  const openai = (settings) => `embedding:\n  provider: openai\n  dimension: 3\n  maxRetries: 0\n${settings}`;
  try {
    mkdirSync(path.join(root, ".rag"));
    writeFileSync(path.join(root, "note.txt"), "alpha\n");

    writeFileSync(configPath, openai("  apiKey: test\n  baseUrl: http://user:hunter2@127.0.0.1:9\n"));
    const url = await runCli(["--verbose", "index"], root);
    assert.match(url.stderr, /Caused by: .*\/\/\*\*\*@127\.0\.0\.1/);
    assert.doesNotMatch(url.stderr, /hunter2/);

    writeFileSync(configPath, openai('  apiKey: "hunter2\\nx"\n  baseUrl: http://127.0.0.1:9\n'));
    const header = await runCli(["--verbose", "index"], root);
    const causes = header.stderr.split("\n").filter((line) => line.includes("Caused by:"));
    assert.ok(causes.length > 0);
    assert.doesNotMatch(causes.join("\n"), /hunter2/);

    writeFileSync(configPath, "embedding:\n  apiKey: hunter2: x\n");
    const yaml = await runCli(["--verbose", "index"], root);
    assert.match(yaml.stderr, /Caused by: .*at line 2, column \d+/);
    assert.doesNotMatch(yaml.stderr, /hunter2/);

    const quiet = await runCli(["index"], root);
    assert.doesNotMatch(quiet.stderr, /Caused by/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
