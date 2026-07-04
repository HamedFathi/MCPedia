import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parse } from "yaml";

import { createDefaultConfigYaml } from "../dist/config/defaults.js";
import { configSchema } from "../dist/config/schema.js";

const completeConfigPath = path.resolve("examples/configs/complete.yaml");

test("the single complete YAML example matches the generated public configuration", () => {
  const yaml = fs.readFileSync(completeConfigPath, "utf8");
  const generated = createDefaultConfigYaml(process.cwd());
  const config = configSchema.parse(parse(yaml));
  const generatedConfig = configSchema.parse(parse(generated));

  assert.deepEqual(config, generatedConfig);
  assert.deepEqual(config.chunking.separators, []);
  assert.deepEqual(config.chunking.languageOverrides, {});
  assert.match(yaml, /apiKey: null/);
  assert.match(yaml, /A non-empty list REPLACES the built-in list/);
  assert.match(yaml, /- "\\n\\n"/);
  assert.match(yaml, /"\.foo": typescript/);
  assert.match(yaml, /"src\/generated\/Legacy\.cs": text/);
  assert.match(yaml, /Candidates = topK × overfetch/);
  assert.match(yaml, /Example alternate path: indexes\/main\.lance/);

  assert.equal(yaml.includes("ftsColumn:"), false);
  assert.equal(/^\s*version:/m.test(yaml), false);
  assert.equal(yaml.includes("endpoint:"), false);
});
