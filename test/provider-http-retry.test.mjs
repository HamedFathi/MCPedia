import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createChatProvider } from "../dist/providers/llm.js";

const prompt = [{ role: "user", content: "Question" }];

test("Ollama chat retries and succeeds after a temporary 503 response", async () => {
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls += 1;
    req.resume();
    res.setHeader("content-type", "application/json");
    if (calls === 1) {
      res.statusCode = 503;
      res.end(JSON.stringify({ error: "server busy, please try again. maximum pending requests exceeded" }));
      return;
    }
    res.end(JSON.stringify({ model: "test", message: { role: "assistant", content: "recovered" }, done: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const chat = createChatProvider({
      provider: "ollama",
      model: "test",
      maxTokens: 32,
      timeoutMs: 2000,
      maxRetries: 1,
      baseUrl: `http://127.0.0.1:${server.address().port}`,
    });
    const answer = await chat.complete(prompt).catch((error) => error.message);
    assert.deepEqual({ calls, answer }, { calls: 2, answer: "recovered" });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
