import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Chunker } from "../dist/chunking/chunker.js";
import { clearParserCache } from "../dist/chunking/treeSitterLoader.js";
import { configSchema } from "../dist/config/schema.js";
import { logger } from "../dist/core/logger.js";

test("codeAware false still splits plain text when the Tree-sitter runtime cannot load", async () => {
  // Simulate a machine without a loadable native binding (e.g. missing VC++ redistributable).
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@xberg-io/tree-sitter-language-pack" && context.parentURL?.endsWith("/treeSitterLoader.js")) {
        throw new Error("The specified module could not be found.");
      }
      return nextResolve(specifier, context);
    },
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-no-native-"));
  const absPath = path.join(root, "notes.txt");
  fs.writeFileSync(absPath, "Ordinary prose.\n");
  const chunker = new Chunker(configSchema.parse({ chunking: { codeAware: false } }).chunking);
  try {
    const result = await chunker.chunkFile({ absPath, relPath: "notes.txt", ext: ".txt" });
    assert.equal(result.strategy, "text");
    assert.deepEqual(result.chunks.map((chunk) => chunk.text), ["Ordinary prose."]);
  } finally {
    chunker.dispose();
    hooks.deregister();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("code files fall back to text with one warning when the Tree-sitter runtime cannot load", async (t) => {
  clearParserCache();
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@xberg-io/tree-sitter-language-pack") throw new Error("The specified module could not be found.");
      return nextResolve(specifier, context);
    },
  });
  const warn = t.mock.method(logger, "warn", () => {});
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-no-native-"));
  const chunker = new Chunker(configSchema.parse({ chunking: { codeAware: true } }).chunking);
  try {
    for (const relPath of ["a.js", "b.py", "c.md"]) {
      const absPath = path.join(root, relPath);
      fs.writeFileSync(absPath, "refund();\n");
      const result = await chunker.chunkFile({ absPath, relPath, ext: path.extname(relPath) });
      assert.equal(result.strategy, "text");
      assert.deepEqual(result.chunks, [{ text: "refund();", startLine: 1, endLine: 1 }]);
    }
    assert.equal(warn.mock.callCount(), 1);
  } finally {
    chunker.dispose();
    hooks.deregister();
    clearParserCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
