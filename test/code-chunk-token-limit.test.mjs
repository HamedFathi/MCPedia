import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Chunker } from "../dist/chunking/chunker.js";
import { Tokenizer } from "../dist/chunking/tokenizer.js";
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

test("packed sibling nodes stay within chunkSize including the text between them", async () => {
  const rows = Array.from({ length: 3000 }, (_, i) => `  ${i},`).join("\n");
  const chunks = await chunkSource("table.js", `export const table = [\n${rows}\n];\n`);

  const { chunkSize, encoding } = chunkingSchema.parse({});
  const tokenizer = new Tokenizer(encoding);
  try {
    const largest = Math.max(...chunks.map((chunk) => tokenizer.count(chunk.text)));
    assert.ok(largest <= chunkSize, `largest chunk has ${largest} tokens, chunkSize is ${chunkSize}`);
  } finally {
    tokenizer.free();
  }
});
