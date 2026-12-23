import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { buildMcpPresentation } from "../dist/mcp/server.js";
import { APP_VERSION } from "../dist/core/version.js";

test("custom MCP identity is advertised to clients and models", () => {
  const root = path.resolve("fixtures/DomainMind-main");
  const paths = resolveRagPaths(root);
  const config = configSchema.parse({
    mcp: {
      name: "domainmindKnowledge",
      title: "DomainMind Knowledge",
      description: "Search the DomainMind codebase.",
      instructions: "Use this server only for DomainMind questions.",
      version: APP_VERSION, // ignored: MCPedia advertises its real package version
    },
  });

  const presentation = buildMcpPresentation(paths, config);
  assert.deepEqual(presentation.serverInfo, {
    name: "domainmindKnowledge",
    title: "DomainMind Knowledge",
    description: "Search the DomainMind codebase.",
    version: APP_VERSION,
  });
  assert.match(presentation.instructions, /^Use this server only for DomainMind questions\./);
  assert.match(presentation.instructions, /domainmind_knowledge_search/);
  assert.match(presentation.instructions, /domainmind_knowledge_tree/);
  assert.match(presentation.responseHeader, /domainmindKnowledge/);
  assert.match(presentation.responseHeader, /DomainMind Knowledge/);
  assert.equal(presentation.toolPrefix, "domainmind_knowledge");
  assert.deepEqual(presentation.toolNames, {
    search: "domainmind_knowledge_search",
    tree: "domainmind_knowledge_tree",
  });
});

test("older configs derive project-aware MCP display metadata", () => {
  const paths = resolveRagPaths(path.resolve("fixtures/billing-api"));
  const config = configSchema.parse({ mcp: { name: "billingKnowledge" } });
  const presentation = buildMcpPresentation(paths, config);

  assert.equal(presentation.serverInfo.name, "billingKnowledge");
  assert.equal(presentation.serverInfo.title, "billing-api Knowledge");
  assert.match(presentation.serverInfo.description, /billing-api/);
  assert.match(presentation.instructions, /billingKnowledge/);
  assert.match(presentation.instructions, /do not mix/i);
  assert.equal(presentation.toolNames.search, "billing_knowledge_search");
  assert.equal(presentation.toolNames.tree, "billing_knowledge_tree");
});

test("tool names can use an explicit trace prefix or legacy unprefixed mode", () => {
  const paths = resolveRagPaths(path.resolve("fixtures/payments"));
  const explicit = configSchema.parse({
    mcp: { name: "paymentsKnowledge", toolNamePrefix: "Payments API", namespaceTools: true },
  });
  assert.deepEqual(buildMcpPresentation(paths, explicit).toolNames, {
    search: "payments_api_search",
    tree: "payments_api_tree",
  });

  const legacy = configSchema.parse({
    mcp: { name: "paymentsKnowledge", namespaceTools: false },
  });
  assert.deepEqual(buildMcpPresentation(paths, legacy).toolNames, {
    search: "search",
    tree: "tree",
  });
});

test("MCP instructions mention only the tools enabled in the configuration", () => {
  const paths = resolveRagPaths(path.resolve("fixtures/payments"));
  const config = configSchema.parse({
    mcp: { name: "paymentsKnowledge", tools: { search: false, tree: true } },
  });
  const { instructions } = buildMcpPresentation(paths, config);

  assert.match(instructions, /payments_knowledge_tree/);
  assert.doesNotMatch(instructions, /payments_knowledge_search/);
});

test("MCP instructions name no tool when every tool is disabled", () => {
  const paths = resolveRagPaths(path.resolve("fixtures/payments"));
  const config = configSchema.parse({
    mcp: { name: "paymentsKnowledge", tools: { search: false, tree: false } },
  });
  const { enabledTools, instructions } = buildMcpPresentation(paths, config);

  assert.deepEqual(enabledTools, []);
  assert.doesNotMatch(instructions, /payments_knowledge_/);
  assert.match(instructions, /tools are disabled/);
});

test("servers with different non-Latin names advertise different tool names", () => {
  const paths = resolveRagPaths(path.resolve("fixtures/payments"));
  const toolNamesFor = (name) =>
    buildMcpPresentation(paths, configSchema.parse({ mcp: { name } })).toolNames;

  assert.notEqual(toolNamesFor("支付知识库").search, toolNamesFor("订单知识库").search);
});

test("partly non-Latin names stay distinct and valid while ASCII names keep their prefix", () => {
  const paths = resolveRagPaths(path.resolve("fixtures/payments"));
  const presentationFor = (mcp) => buildMcpPresentation(paths, configSchema.parse({ mcp }));

  const payments = presentationFor({ name: "支付-api" });
  assert.notEqual(payments.toolPrefix, presentationFor({ name: "订单-api" }).toolPrefix);
  assert.equal(payments.toolPrefix, presentationFor({ name: "other", toolNamePrefix: "支付-api" }).toolPrefix);
  assert.match(payments.toolNames.search, /^api_[0-9a-f]{8}_search$/);
  assert.match(presentationFor({ name: `${"a".repeat(200)}é` }).toolNames.search, /^[a-z0-9_]{1,64}$/);

  assert.equal(presentationFor({ name: "billing-api-knowledge" }).toolPrefix, "billing_api_knowledge");
  assert.equal(presentationFor({ name: "a".repeat(200) }).toolPrefix, "a".repeat(96));
  assert.equal(presentationFor({ name: "---" }).toolPrefix, "mcpedia");
});

test("response header claims no tool prefix when namespacing is disabled", () => {
  const paths = resolveRagPaths(path.resolve("fixtures/payments"));
  const config = configSchema.parse({ mcp: { name: "paymentsKnowledge", namespaceTools: false } });
  const { responseHeader, toolNames } = buildMcpPresentation(paths, config);

  assert.equal(toolNames.search, "search");
  assert.doesNotMatch(responseHeader, /MCP tool prefix: payments_knowledge/);
});
