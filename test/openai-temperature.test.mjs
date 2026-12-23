import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";

import { createDefaultConfigYaml } from "../dist/config/defaults.js";
import { loadConfig } from "../dist/config/loader.js";
import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { createChatProvider } from "../dist/providers/llm.js";

/** Load an OpenAI config through the real loader, ask once, and return the request body. */
async function openAIRequestFor(extraYaml) {
  let request;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    request = JSON.parse(body);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      id: "resp_1",
      object: "response",
      status: "completed",
      output: [{
        id: "msg_1",
        type: "message",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text: "ok", annotations: [] }],
      }],
    }));
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-openai-temperature-"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const paths = resolveRagPaths(root);
    fs.mkdirSync(paths.ragDir);
    fs.writeFileSync(paths.configPath, `
llm:
  provider: openai
  model: test
  apiKey: test
  baseUrl: http://127.0.0.1:${server.address().port}/v1
${extraYaml}`);
    await createChatProvider(loadConfig(paths).llm).complete([{ role: "user", content: "Question" }]);
    return request;
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("OpenAI requests omit temperature when the config does not set one", async () => {
  const request = await openAIRequestFor("");
  assert.equal(request.temperature, undefined);
});

test("OpenAI requests carry a temperature set in the config", async () => {
  const request = await openAIRequestFor("  temperature: 0.7\n");
  assert.equal(request.temperature, 0.7);
});

test("the generated config sends 0.2 to Ollama and Gemini and no temperature to OpenAI", async () => {
  let request;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    request = JSON.parse(body);
    res.setHeader("content-type", "application/json");
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const generated = parse(createDefaultConfigYaml(process.cwd()));
    assert.equal(generated.llm.temperature, null);
    const sent = {};
    for (const provider of ["ollama", "gemini", "openai"]) {
      for (const temperature of [null, 0]) {
        const { llm } = configSchema.parse({
          llm: {
            ...generated.llm,
            provider,
            temperature,
            apiKey: "test",
            maxRetries: 0,
            baseUrl: `http://127.0.0.1:${server.address().port}`,
          },
        });
        // The stub's empty reply is not a valid answer; only the request matters here.
        await assert.rejects(createChatProvider(llm).complete([{ role: "user", content: "Question" }]));
        sent[`${provider} ${temperature}`] = (request.options ?? request.generationConfig ?? request).temperature;
      }
    }
    assert.deepEqual(sent, {
      "ollama null": 0.2,
      "ollama 0": 0,
      "gemini null": 0.2,
      "gemini 0": 0,
      "openai null": undefined,
      "openai 0": 0,
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
