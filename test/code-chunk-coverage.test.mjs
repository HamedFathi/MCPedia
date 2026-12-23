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

test("splitting an oversized Python function keeps its header and escaped docstring searchable", async () => {
  const rules = Array.from({ length: 400 }, (_, i) => `    Rule${i} describes refund handling.`);
  const source = [
    "async def refund(order):",
    '    """Refund policy.',
    ...rules,
    "    Exported rows are separated by \\n characters.",
    '    """',
    "    return order",
    "",
  ].join("\n");

  const indexed = (await chunkSource("refund.py", source)).map((chunk) => chunk.text).join("\n");
  const words = [...new Set(source.match(/\w+/g))];
  const missing = words.filter((word) => !indexed.includes(word));
  assert.equal(missing.length, 0, `${missing.length} source words are in no chunk, e.g. ${missing.slice(0, 6)}`);
});
