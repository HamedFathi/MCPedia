import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { configSchema } from "../dist/config/schema.js";
import { createChatProvider } from "../dist/providers/llm.js";

test("Anthropic answers with default settings on a model that does not support temperature", async () => {
  // Models released after Claude Opus 4.6 reject any temperature other than 1.0 with a 400 error.
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { temperature } = JSON.parse(body);
    const rejected = temperature !== undefined && temperature !== 1;
    res.writeHead(rejected ? 400 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(rejected
      ? { type: "error", error: { type: "invalid_request_error", message: `temperature ${temperature} is not supported` } }
      : {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-opus-5",
          content: [{ type: "text", text: "grounded answer" }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const { llm } = configSchema.parse({
      llm: {
        provider: "anthropic",
        model: "claude-opus-5",
        apiKey: "test",
        baseUrl: `http://127.0.0.1:${server.address().port}`,
      },
    });
    const answer = await createChatProvider(llm)
      .complete([{ role: "user", content: "Question" }])
      .catch((error) => error.message);
    assert.equal(answer, "grounded answer");
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
