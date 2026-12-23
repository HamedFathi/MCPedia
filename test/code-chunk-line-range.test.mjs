import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Chunker } from "../dist/chunking/chunker.js";
import { chunkingSchema } from "../dist/config/schema.js";

/** Chunk a real file with its real grammar and the default chunking config. */
async function chunkSource(name, source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-code-chunks-"));
  const chunker = new Chunker(chunkingSchema.parse({}));
  try {
    const absPath = path.join(dir, name);
    fs.writeFileSync(absPath, source);
    const result = await chunker.chunkFile({ absPath, relPath: name, ext: path.extname(name) });
    assert.equal(result.strategy, "tree-sitter");
    return result.chunks;
  } finally {
    chunker.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("each part of a split oversized comment reports the lines it contains", async () => {
  const rules = Array.from({ length: 900 }, (_, i) => ` * rule ${i} explains refund case ${i}`);
  const source = ["/*", ...rules, " */", "refund();", ""].join("\n");
  const sourceLines = source.split("\n").map((line) => line.trim());

  const chunks = await chunkSource("refund.js", source);
  assert.ok(chunks.length > 1);
  const reported = chunks.map(({ startLine, endLine }) => [startLine, endLine]);
  const actual = chunks.map(({ text }) => {
    const lines = text.split("\n").map((line) => line.trim());
    return [sourceLines.indexOf(lines[0]) + 1, sourceLines.indexOf(lines.at(-1)) + 1];
  });
  assert.deepEqual(reported, actual);
});
