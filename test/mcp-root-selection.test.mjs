import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("mcp serves the positional root when --root names another project", () => {
  const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-root-selection-")));
  try {
    const positional = path.join(parent, "positional");
    const option = path.join(parent, "option");
    fs.mkdirSync(positional);
    fs.mkdirSync(option);

    // Neither project is initialized, so the startup error names the selected root.
    const result = spawnSync(
      process.execPath,
      [path.resolve("dist/index.js"), "mcp", positional, "--root", option],
      { cwd: parent, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" }, timeout: 30_000 },
    );
    const selected = /config\.yaml found in (.+)\.\r?$/m.exec(result.stderr)?.[1];
    assert.equal(selected, positional);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
