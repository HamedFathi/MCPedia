import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Chunker } from "../dist/chunking/chunker.js";
import { configSchema } from "../dist/config/schema.js";

test("chunks a document that mentions a tokenizer control marker as ordinary text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcpedia-special-token-"));
  const chunker = new Chunker(configSchema.parse({}).chunking);
  try {
    const absPath = join(dir, "notes.txt");
    const source = "GPT training documents are separated by the <|endoftext|> marker.";
    writeFileSync(absPath, source);

    const result = await chunker.chunkFile({ absPath, relPath: "notes.txt", ext: ".txt" });

    assert.deepEqual(result?.chunks.map((chunk) => chunk.text), [source]);
  } finally {
    chunker.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
