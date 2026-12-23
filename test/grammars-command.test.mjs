import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("grammars --detect reports the grammar that indexing uses for MCPedia-mapped project files", () => {
  const detect = (file) =>
    spawnSync(process.execPath, ["dist/index.js", "grammars", "--detect", file], { encoding: "utf8" }).stdout.trim();

  assert.deepEqual(["CMakeLists.txt", "src/App.csproj"].map(detect), [
    "CMakeLists.txt: cmake",
    "src/App.csproj: xml",
  ]);
});

test("grammars --detect uses the shebang of an existing file, as indexing does", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-detect-"));
  const script = path.join(root, "deploy");
  try {
    fs.writeFileSync(script, "#!/usr/bin/env python3\nprint(1)\n");
    const result = spawnSync(process.execPath, ["dist/index.js", "grammars", "--detect", script], { encoding: "utf8" });
    assert.equal(result.stdout.trim(), `${script}: python`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
