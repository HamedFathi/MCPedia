import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";

import { createChatProvider } from "../dist/providers/llm.js";

const prompt = [{ role: "user", content: "Question" }];

test("provider errors do not reveal a password embedded in the configured baseUrl", async () => {
  for (const provider of ["ollama", "gemini"]) {
    const chat = createChatProvider({
      provider,
      model: "test",
      apiKey: "test",
      maxTokens: 32,
      timeoutMs: 2000,
      maxRetries: 0,
      baseUrl: "http://gateway-user:gateway-password@127.0.0.1:9",
    });
    await assert.rejects(chat.complete(prompt), (error) => {
      assert.doesNotMatch(error.message, /gateway-password/);
      return true;
    });
  }
});

test("provider errors and their causes do not reveal credentials", async () => {
  for (const provider of ["ollama", "openai", "anthropic", "gemini"]) {
    for (const [apiKey, baseUrl] of [
      ["test", "http://gateway-user:gateway-password@127.0.0.1:9"],
      ["key-start\nkey-end", "http://127.0.0.1:9"],
    ]) {
      const chat = createChatProvider({
        provider,
        model: "test",
        apiKey,
        maxTokens: 32,
        timeoutMs: 2000,
        maxRetries: 0,
        baseUrl,
      });
      await assert.rejects(chat.complete(prompt), (error) => {
        assert.ok(error.cause);
        assert.doesNotMatch(inspect(error, { depth: null }), /gateway-password|key-end/);
        return true;
      });
    }
  }
});
