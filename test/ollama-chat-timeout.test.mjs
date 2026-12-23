import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createChatProvider } from "../dist/providers/llm.js";

test("Ollama chat fails once timeoutMs elapses when the server never answers", async () => {
  const server = http.createServer(() => {});
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const chat = createChatProvider({
    provider: "ollama",
    model: "test",
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    maxTokens: 32,
    temperature: 0.2,
    timeoutMs: 100,
    maxRetries: 0,
  });

  let timer;
  try {
    const outcome = await Promise.race([
      chat.complete([{ role: "user", content: "Question" }]).then(() => "answered", () => "failed"),
      new Promise((resolve) => { timer = setTimeout(resolve, 3000, "still waiting after 3000 ms"); }),
    ]);
    assert.equal(outcome, "failed");
  } finally {
    clearTimeout(timer);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
