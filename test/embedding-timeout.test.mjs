import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createEmbeddingProvider } from "../dist/providers/embeddings.js";

test("Ollama embedding request fails once timeoutMs elapses without a response", async () => {
  // The server accepts the request and answers only long after timeoutMs.
  const server = http.createServer((req, res) => {
    req.resume();
    const timer = setTimeout(() => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ model: "test", embeddings: [[1, 2, 3]] }));
    }, 3_000);
    res.on("close", () => clearTimeout(timer));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const embeddings = createEmbeddingProvider({
      provider: "ollama",
      model: "test",
      dimension: 3,
      batchSize: 1,
      timeoutMs: 200,
      maxRetries: 0,
      baseUrl: `http://127.0.0.1:${server.address().port}`,
    });
    await assert.rejects(embeddings.embed(["x"], "query"), /Ollama embedding failed/);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Ollama timeoutMs covers a stalled response body and is not multiplied by maxRetries", async () => {
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls += 1;
    req.resume();
    res.setHeader("content-type", "application/json");
    res.write('{"model":"test","embeddings":');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const embeddings = createEmbeddingProvider({
      provider: "ollama",
      model: "test",
      dimension: 3,
      batchSize: 1,
      timeoutMs: 200,
      maxRetries: 2,
      baseUrl: `http://127.0.0.1:${server.address().port}`,
    });
    await assert.rejects(embeddings.embed(["x"], "query"), /Ollama embedding failed: .*200 ms/);
    assert.equal(calls, 1);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
