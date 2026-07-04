import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { loadConfig } from "../dist/config/loader.js";
import { resolveRagPaths } from "../dist/core/paths.js";


test("legacy endpoint and retired internal fields migrate without breaking old YAML", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-legacy-config-"));
  const paths = resolveRagPaths(root);
  fs.mkdirSync(paths.ragDir, { recursive: true });
  fs.writeFileSync(
    paths.configPath,
    `embedding:\n  endpoint: http://localhost:11434\nsearch:\n  ftsColumn: text\nmcp:\n  version: 0.2.5\n`,
  );

  try {
    const config = loadConfig(paths);
    assert.equal(config.embedding.baseUrl, "http://localhost:11434");
    assert.equal("ftsColumn" in config.search, false);
    assert.equal("version" in config.mcp, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
