import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { Chunker } from "../dist/chunking/chunker.js";
import { configSchema } from "../dist/config/schema.js";

test("keeps paragraphs whole when a text file uses Windows line endings", async () => {
  const paragraphs = [
    "Tokens expire after one hour.\nRefresh them before that.",
    "Invoices are created nightly.\nFailed invoices are retried.\nRetries stop after three days.",
    "Backups run every Sunday.\nThey are kept for a month.",
  ];
  const source = paragraphs.join("\n\n");
  const dir = mkdtempSync(join(tmpdir(), "mcpedia-crlf-"));
  const { chunking } = configSchema.parse({ chunking: { chunkSize: 24, chunkOverlap: 0 } });
  const chunker = new Chunker(chunking);
  const chunkTexts = async (name, content) => {
    const absPath = join(dir, name);
    writeFileSync(absPath, content);
    const result = await chunker.chunkFile({ absPath, relPath: name, ext: ".txt" });
    return result?.chunks.map((chunk) => chunk.text.replaceAll("\r\n", "\n"));
  };
  try {
    const lfChunks = await chunkTexts("lf.txt", source);
    const crlfChunks = await chunkTexts("crlf.txt", source.replaceAll("\n", "\r\n"));

    assert.deepEqual(lfChunks, paragraphs);
    assert.deepEqual(
      crlfChunks,
      lfChunks,
      "CRLF paragraphs must be split at the same boundaries as LF paragraphs",
    );
  } finally {
    chunker.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Windows line endings change neither chunks nor line numbers", async () => {
  const source = ["Intro line one.", "Intro line two.", "", "---", "Rules follow here.", "They are short.", "", "Closing words."];
  const dir = mkdtempSync(join(tmpdir(), "mcpedia-crlf-"));
  const chunkBoth = async (separators) => {
    const { chunking } = configSchema.parse({ chunking: { chunkSize: 14, chunkOverlap: 0, separators } });
    const chunker = new Chunker(chunking);
    try {
      const results = [];
      for (const eol of ["\n", "\r\n"]) {
        const absPath = join(dir, "rules.txt");
        writeFileSync(absPath, source.join(eol));
        results.push((await chunker.chunkFile({ absPath, relPath: "rules.txt", ext: ".txt" })).chunks);
      }
      return results;
    } finally {
      chunker.dispose();
    }
  };
  try {
    const [lf, crlf] = await chunkBoth([]);
    assert.deepEqual(crlf, lf);
    assert.ok(lf.some(({ text, startLine }) => text.startsWith("---\n") && startLine === 4));

    const [, custom] = await chunkBoth(["\r\n\r\n", " "]);
    assert.ok(custom.some(({ text, startLine }) => text.startsWith("---\n") && startLine === 4));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
