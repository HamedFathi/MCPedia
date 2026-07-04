import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";

import { configSchema } from "../dist/config/schema.js";

const configDir = path.resolve("examples/configs");
const vscodeDir = path.resolve("examples/vscode");

test("all example YAML configurations validate against the public schema", () => {
  const files = fs.readdirSync(configDir).filter((name) => name.endsWith(".yaml"));
  assert.ok(files.length >= 5);

  for (const name of files) {
    const raw = parse(fs.readFileSync(path.join(configDir, name), "utf8"));
    const result = configSchema.safeParse(raw);
    assert.equal(result.success, true, `${name}: ${result.success ? "" : result.error.message}`);
  }
});

test("all VS Code MCP examples are valid JSON with stdio servers", () => {
  const files = fs.readdirSync(vscodeDir).filter((name) => name.endsWith(".json"));
  assert.ok(files.length >= 2);

  for (const name of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(vscodeDir, name), "utf8"));
    assert.ok(raw.servers && typeof raw.servers === "object", `${name}: missing servers`);
    for (const server of Object.values(raw.servers)) {
      assert.equal(server.type, "stdio", `${name}: expected stdio type`);
      assert.equal(typeof server.command, "string", `${name}: missing command`);
      assert.ok(Array.isArray(server.args), `${name}: args must be an array`);
      assert.ok(server.args.includes("mcp"), `${name}: MCPedia launch must include the mcp subcommand`);
      assert.equal(typeof server.cwd, "string", `${name}: missing cwd`);
    }
  }
});
