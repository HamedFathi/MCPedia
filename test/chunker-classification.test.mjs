import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Chunker } from "../dist/chunking/chunker.js";

test("a text file whose name matches an Object prototype member is chunked as plain text", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-grammar-"));
  const absPath = path.join(root, "constructor");
  fs.writeFileSync(absPath, "ordinary prose\n");
  const chunker = new Chunker({
    chunkSize: 200,
    chunkOverlap: 20,
    encoding: "o200k_base",
    codeAware: true,
    separators: [],
    languageOverrides: {},
  });
  try {
    let result;
    await assert.doesNotReject(async () => {
      result = await chunker.chunkFile({ absPath, relPath: "constructor", ext: "", sizeBytes: 15 });
    });
    assert.equal(result.language, "text");
    assert.equal(result.strategy, "text");
  } finally {
    chunker.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
