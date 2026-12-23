import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createEmbeddingProvider } from "../dist/providers/embeddings.js";
import { createChatProvider } from "../dist/providers/llm.js";

async function startMockProviderServer() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url ?? "", body });

    res.setHeader("content-type", "application/json");
    const url = req.url ?? "";

    if (url.includes("/api/embed")) {
      res.end(JSON.stringify({
        model: "test",
        embeddings: [[1, 2, 3]],
        total_duration: 1,
        load_duration: 1,
        prompt_eval_count: 1,
      }));
      return;
    }
    if (url.endsWith("/embeddings")) {
      res.end(JSON.stringify({
        object: "list",
        data: [{ object: "embedding", index: 0, embedding: [1, 2, 3] }],
        model: "test",
        usage: { prompt_tokens: 1, total_tokens: 1 },
      }));
      return;
    }
    if (url.includes("batchEmbedContents")) {
      res.end(JSON.stringify({ embeddings: [{ values: [1, 2, 3] }] }));
      return;
    }
    if (url.includes("/api/chat")) {
      res.end(JSON.stringify({
        model: "test",
        created_at: "",
        message: { role: "assistant", content: "ollama ok" },
        done: true,
      }));
      return;
    }
    if (url.includes("/responses")) {
      res.end(JSON.stringify({
        id: "resp_1",
        object: "response",
        created_at: 1,
        status: "completed",
        error: null,
        incomplete_details: null,
        instructions: null,
        max_output_tokens: 32,
        model: "test",
        output: [{
          id: "msg_1",
          type: "message",
          status: "completed",
          role: "assistant",
          content: [{ type: "output_text", text: "openai ok", annotations: [], logprobs: [] }],
        }],
        parallel_tool_calls: true,
        previous_response_id: null,
        reasoning: { effort: null, summary: null },
        store: false,
        temperature: 0.2,
        text: { format: { type: "text" } },
        tool_choice: "auto",
        tools: [],
        top_p: 1,
        truncation: "disabled",
        usage: {
          input_tokens: 1,
          input_tokens_details: { cached_tokens: 0 },
          output_tokens: 1,
          output_tokens_details: { reasoning_tokens: 0 },
          total_tokens: 2,
        },
        metadata: {},
      }));
      return;
    }
    if (url.includes("/messages")) {
      res.end(JSON.stringify({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "test",
        content: [{ type: "text", text: "anthropic ok" }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }));
      return;
    }
    if (url.includes("generateContent")) {
      res.end(JSON.stringify({
        candidates: [{
          content: { role: "model", parts: [{ text: "gemini ok" }] },
          finishReason: "STOP",
          index: 0,
        }],
      }));
      return;
    }

    res.statusCode = 404;
    res.end(JSON.stringify({ error: `unhandled ${url}` }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    requests,
    root: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

test("all official SDK provider adapters complete a local round trip", async () => {
  const mock = await startMockProviderServer();
  const embeddingBase = {
    model: "test",
    dimension: 3,
    batchSize: 2,
    timeoutMs: 2000,
    maxRetries: 0,
  };
  const llmBase = {
    model: "test",
    maxTokens: 32,
    temperature: 0.2,
    timeoutMs: 2000,
    maxRetries: 0,
  };
  const prompt = [
    { role: "system", content: "Ground the answer." },
    { role: "user", content: "Question" },
  ];

  try {
    assert.deepEqual(
      await createEmbeddingProvider({ ...embeddingBase, provider: "ollama", baseUrl: mock.root }).embed(["x"]),
      [[1, 2, 3]],
    );
    assert.deepEqual(
      await createEmbeddingProvider({
        ...embeddingBase,
        provider: "openai",
        apiKey: "test",
        baseUrl: `${mock.root}/v1`,
      }).embed(["x"]),
      [[1, 2, 3]],
    );
    assert.deepEqual(
      await createEmbeddingProvider({
        ...embeddingBase,
        provider: "gemini",
        apiKey: "test",
        baseUrl: mock.root,
      }).embed(["x"], "query"),
      [[1, 2, 3]],
    );

    assert.equal(
      await createChatProvider({ ...llmBase, provider: "ollama", baseUrl: mock.root }).complete(prompt),
      "ollama ok",
    );
    assert.equal(
      await createChatProvider({
        ...llmBase,
        provider: "openai",
        apiKey: "test",
        baseUrl: `${mock.root}/v1`,
      }).complete(prompt),
      "openai ok",
    );
    assert.equal(
      await createChatProvider({
        ...llmBase,
        provider: "anthropic",
        apiKey: "test",
        baseUrl: mock.root,
      }).complete(prompt),
      "anthropic ok",
    );
    assert.equal(
      await createChatProvider({
        ...llmBase,
        provider: "gemini",
        apiKey: "test",
        baseUrl: mock.root,
      }).complete(prompt),
      "gemini ok",
    );

    const geminiEmbedding = mock.requests.find((request) => request.url.includes("batchEmbedContents"));
    assert.ok(geminiEmbedding);
    assert.match(geminiEmbedding.body, /RETRIEVAL_QUERY/);
    assert.match(geminiEmbedding.body, /"outputDimensionality":3/);

    const anthropicMessage = mock.requests.find((request) => request.url === "/v1/messages");
    assert.equal("temperature" in JSON.parse(anthropicMessage.body), false);

    const urls = mock.requests.map((request) => request.url);
    assert.ok(urls.some((url) => url === "/api/embed"));
    assert.ok(urls.some((url) => url === "/v1/embeddings"));
    assert.ok(urls.some((url) => url === "/v1/responses"));
    assert.ok(urls.some((url) => url === "/v1/messages"));
    assert.ok(urls.some((url) => url.includes("generateContent")));
  } finally {
    await mock.close();
  }
});
