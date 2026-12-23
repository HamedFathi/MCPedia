import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createChatProvider } from "../dist/providers/llm.js";

const prompt = [{ role: "user", content: "Question" }];

for (const [provider, success] of [
  ["ollama", { model: "test", message: { role: "assistant", content: "recovered" }, done: true }],
  ["gemini", { candidates: [{ content: { role: "model", parts: [{ text: "recovered" }] }, finishReason: "STOP" }] }],
]) {
  test(`${provider} chat retries and succeeds after the connection is dropped`, async () => {
    let calls = 0;
    const server = http.createServer((req, res) => {
      calls += 1;
      req.resume();
      if (calls === 1) {
        req.socket.destroy();
        return;
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(success));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const chat = createChatProvider({
        provider,
        model: "test",
        apiKey: "test",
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
}
