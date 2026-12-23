import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));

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

test("index summary counts only the files that contributed chunks", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mcpedia-index-"));
  const provider = await startEmbeddingServer();
  try {
    mkdirSync(path.join(root, ".rag"));
    writeFileSync(path.join(root, ".rag", "config.yaml"), JSON.stringify({
      embedding: { provider: "ollama", model: "test", baseUrl: provider.root, dimension: 3, maxRetries: 0 },
    }));
    writeFileSync(path.join(root, "alpha.txt"), "alpha apples");
    writeFileSync(path.join(root, "empty.txt"), "");
    writeFileSync(path.join(root, "corrupt.pdf"), "not a pdf");

    const child = spawn(process.execPath, [cli, "index"], {
      cwd: root,
      env: { ...process.env, MCPEDIA_ROOT: "", NO_COLOR: "1" },
    });
    let output = "";
    child.stdout.on("data", (data) => { output += data; });
    child.stderr.on("data", (data) => { output += data; });
    const [exitCode] = await once(child, "close");

    assert.equal(exitCode, 0, output);
    assert.equal(output.match(/Indexed \d+ chunks from \d+ files/)?.[0], "Indexed 1 chunks from 1 files");
  } finally {
    await provider.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
