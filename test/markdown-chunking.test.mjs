import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Chunker } from "../dist/chunking/chunker.js";
import { loadLanguagePack } from "../dist/chunking/treeSitterLoader.js";
import { configSchema } from "../dist/config/schema.js";

test("Markdown files use the recursive text strategy when a Markdown grammar is available", async (t) => {
  const source = "# Guide\n\nInstall the tool.\n";
  // Stand-in grammar, so the test never downloads the real one.
  const rootNode = {
    kind: () => "document",
    startByte: () => 0,
    endByte: () => Buffer.byteLength(source),
    startPosition: () => ({ row: 0, column: 0 }),
    endPosition: () => ({ row: 3, column: 0 }),
    namedChildCount: () => 0,
    namedChild: () => null,
    childByFieldName: () => null,
  };
  const pack = await loadLanguagePack();
  t.mock.method(pack, "getParser", () => ({ parse: () => ({ rootNode: () => rootNode }) }));

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-markdown-"));
  const absPath = path.join(root, "guide.md");
  fs.writeFileSync(absPath, source);
  const chunker = new Chunker(configSchema.parse({}).chunking);
  try {
    const result = await chunker.chunkFile({ absPath, relPath: "guide.md", ext: ".md" });
    assert.equal(result.strategy, "text");
  } finally {
    chunker.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Markdown, MDX and files overridden to markdown keep the markdown language with text chunks", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-markdown-"));
  const chunker = new Chunker(configSchema.parse({ chunking: { languageOverrides: { ".foo": "Markdown" } } }).chunking);
  try {
    for (const relPath of ["guide.md", "guide.mdx", "guide.foo"]) {
      const absPath = path.join(root, relPath);
      fs.writeFileSync(absPath, "# Guide\n\nInstall the tool.\n");
      const { language, strategy } = await chunker.chunkFile({ absPath, relPath, ext: path.extname(relPath) });
      assert.deepEqual({ relPath, language, strategy }, { relPath, language: "markdown", strategy: "text" });
    }
  } finally {
    chunker.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
