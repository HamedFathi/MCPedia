import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Chunker } from "../dist/chunking/chunker.js";
import { configSchema } from "../dist/config/schema.js";

test("text chunks that open with the same boilerplate report the lines they were taken from", async () => {
  const boilerplate = "All notable changes in this release are listed below, grouped by the component they affect.";
  const lines = ["alpha", "beta", "gamma"].flatMap((name) => [boilerplate, `Only ${name} changed.`, ""]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-lines-"));
  const absPath = path.join(root, "changes.txt");
  fs.writeFileSync(absPath, lines.join("\n"));

  const chunker = new Chunker(configSchema.parse({ chunking: { chunkSize: 30, chunkOverlap: 0 } }).chunking);
  try {
    const result = await chunker.chunkFile({ absPath, relPath: "changes.txt", ext: ".txt" });
    assert.equal(result.chunks.length, 3);
    assert.deepEqual(
      result.chunks.map(({ startLine, endLine }) => lines.slice(startLine - 1, endLine).join("\n")),
      result.chunks.map(({ text }) => text),
    );
  } finally {
    chunker.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("overlapping text chunks report the lines they were taken from", async () => {
  const lines = Array.from({ length: 40 }, (_, i) => (i % 5 === 4 ? "" : i % 5 === 0 ? "Same opening line." : `Fact ${i}.`));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-lines-"));
  const absPath = path.join(root, "facts.txt");
  fs.writeFileSync(absPath, lines.join("\n"));

  const chunker = new Chunker(
    configSchema.parse({ chunking: { chunkSize: 30, chunkOverlap: 12, separators: ["\n", " ", ""] } }).chunking,
  );
  try {
    const { chunks } = await chunker.chunkFile({ absPath, relPath: "facts.txt", ext: ".txt" });
    assert.ok(chunks.some((chunk, i) => i > 0 && chunk.startLine <= chunks[i - 1].endLine), "chunks must overlap");
    for (const { text, startLine, endLine } of chunks) {
      assert.equal(lines.slice(startLine - 1, endLine).join("\n"), text);
    }
  } finally {
    chunker.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
