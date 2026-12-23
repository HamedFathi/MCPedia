import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createChatProvider } from "../dist/providers/llm.js";

test("an answer that hits maxTokens before any text fails with an actionable hint", async () => {
  const server = http.createServer((req, res) => {
    req.resume();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      id: "resp_1",
      object: "response",
      status: "incomplete",
      error: null,
      incomplete_details: { reason: "max_output_tokens" },
      output: [{ id: "rs_1", type: "reasoning", summary: [] }],
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const chat = createChatProvider({
    provider: "openai",
    model: "test",
    apiKey: "test",
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    maxTokens: 32,
    temperature: 0.2,
    timeoutMs: 2000,
    maxRetries: 0,
  });

  try {
    const error = await chat.complete([{ role: "user", content: "Question" }]).then(() => undefined, (e) => e);
    assert.ok(error?.hint, `expected a hint with the failure, got only: ${error?.message}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("an empty answer names the provider's reason and blames llm.maxTokens only for the token limit", async () => {
  const openai = (fields) => ({ id: "resp_1", object: "response", error: null, incomplete_details: null, output: [], ...fields });
  const anthropic = (stop_reason) => ({ id: "msg_1", type: "message", role: "assistant", content: [], stop_reason });
  const ollama = (done_reason) => ({ model: "test", message: { role: "assistant", content: "" }, done: true, done_reason });
  let reply;
  const server = http.createServer((req, res) => {
    req.resume();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    for (const [provider, body, reason, tokenLimit] of [
      ["ollama", ollama("length"), "length", true],
      ["ollama", ollama("stop"), "stop", false],
      ["anthropic", anthropic("max_tokens"), "max_tokens", true],
      ["anthropic", anthropic("refusal"), "refusal", false],
      ["gemini", { candidates: [{ finishReason: "MAX_TOKENS" }] }, "MAX_TOKENS", true],
      ["gemini", { promptFeedback: { blockReason: "SAFETY" } }, "SAFETY", false],
      ["openai", openai({ status: "incomplete", incomplete_details: { reason: "content_filter" } }), "content_filter", false],
      ["openai", openai({ status: "failed", error: { code: "server_error", message: "model crashed" } }), "model crashed", false],
      ["openai", openai({
        status: "completed",
        output: [{ id: "m", type: "message", role: "assistant", status: "completed", content: [{ type: "refusal", refusal: "I cannot help" }] }],
      }), "I cannot help", false],
    ]) {
      reply = body;
      const chat = createChatProvider({
        provider,
        model: "test",
        apiKey: "test",
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        maxTokens: 32,
        timeoutMs: 2000,
        maxRetries: 0,
      });
      const error = await chat.complete([{ role: "user", content: "Question" }]).then(() => undefined, (e) => e);
      assert.ok(error.message.includes(`(reason: ${reason})`), `${provider}: ${error.message}`);
      assert.equal(error.hint.includes("llm.maxTokens"), tokenLimit, `${provider} ${reason}: ${error.hint}`);
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
