import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { chunkCode } from "../dist/chunking/codeChunker.js";
import { RecursiveTextSplitter } from "../dist/chunking/recursiveTextSplitter.js";
import { Tokenizer } from "../dist/chunking/tokenizer.js";

class FakeNode {
  constructor(source, kind, start, end, children = [], fields = {}) {
    this.source = source;
    this.nodeKind = kind;
    this.start = start;
    this.end = end;
    this.children = children;
    this.fields = fields;
  }
  kind() { return this.nodeKind; }
  startByte() { return this.start; }
  endByte() { return this.end; }
  startPosition() {
    const before = this.source.slice(0, this.start);
    return { row: before.split("\n").length - 1, column: this.start - (before.lastIndexOf("\n") + 1) };
  }
  endPosition() {
    const before = this.source.slice(0, this.end);
    return { row: before.split("\n").length - 1, column: this.end - (before.lastIndexOf("\n") + 1) };
  }
  namedChildCount() { return this.children.length; }
  namedChild(index) { return this.children[index] ?? null; }
  childByFieldName(name) { return this.fields[name] ?? null; }
}

test("the classic tree-sitter ABI-bound package is not a runtime dependency", () => {
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  assert.equal(pkg.dependencies?.["tree-sitter"], undefined);
  assert.equal(pkg.dependencies?.["@xberg-io/tree-sitter-language-pack"], "2.2.0");

  const loader = fs.readFileSync("src/chunking/treeSitterLoader.ts", "utf8");
  assert.equal(/from\s+["']tree-sitter["']/.test(loader), false);
  assert.match(loader, /getParser\(canonical\)/);
});

test("the language-pack N-API binding loads through MCPedia's guarded runtime path", async () => {
  const { loadLanguagePack } = await import("../dist/chunking/treeSitterLoader.js");
  const pack = await loadLanguagePack();
  assert.equal(typeof pack.getParser, "function");
  assert.equal(typeof pack.hasLanguage, "function");
  assert.equal(pack.hasLanguage("javascript"), true);

  const root = pack.getParser("javascript").parse("function alpha() {}\n").rootNode();
  assert.equal(root.namedChild(0).kind(), "function_declaration");
});

test("structural chunking consumes the language-pack Parser/Node method API", () => {
  const source = "function alpha() { return 1; }\nfunction beta() { return 2; }\n";
  const alphaStart = source.indexOf("function alpha");
  const alphaEnd = source.indexOf("\n");
  const betaStart = source.indexOf("function beta");
  const betaEnd = source.lastIndexOf("}") + 1;

  const alphaNameStart = source.indexOf("alpha");
  const betaNameStart = source.indexOf("beta");
  const alphaName = new FakeNode(source, "identifier", alphaNameStart, alphaNameStart + 5);
  const betaName = new FakeNode(source, "identifier", betaNameStart, betaNameStart + 4);
  const alpha = new FakeNode(source, "function_declaration", alphaStart, alphaEnd, [alphaName], { name: alphaName });
  const beta = new FakeNode(source, "function_declaration", betaStart, betaEnd, [betaName], { name: betaName });
  const root = new FakeNode(source, "program", 0, source.length, [alpha, beta]);
  const parser = { parse: () => ({ rootNode: () => root }) };

  const tokenizer = new Tokenizer("o200k_base");
  try {
    const splitter = new RecursiveTextSplitter(tokenizer, { chunkSize: 12, chunkOverlap: 2 });
    const chunks = chunkCode(source, parser, tokenizer, 12, splitter);
    assert.equal(chunks.length, 2);
    assert.deepEqual(chunks.map((chunk) => chunk.symbol), ["alpha", "beta"]);
    assert.ok(chunks.every((chunk) => chunk.startLine >= 1));
  } finally {
    tokenizer.free();
  }
});

test("language detection uses canonical package identifiers and broad catalog support", async () => {
  const { classifyFile } = await import("../dist/files/languages.js");
  const { canonicalLanguageName } = await import("../dist/chunking/treeSitterLoader.js");

  assert.equal(canonicalLanguageName("c_sharp"), "csharp");
  assert.equal(canonicalLanguageName("C#"), "csharp");
  assert.deepEqual(await classifyFile("src/Example.cs", "public class Example {}"), {
    type: "code",
    language: "csharp",
  });
  assert.deepEqual(await classifyFile("CMakeLists.txt", "project(example)"), {
    type: "code",
    language: "cmake",
  });
  assert.deepEqual(await classifyFile("Directory.Build.props", "<Project />"), {
    type: "code",
    language: "xml",
  });
  assert.deepEqual(await classifyFile("notes.txt", "ordinary prose"), { type: "text" });
});

test("language overrides can force a canonical grammar or plain text", async () => {
  const { classifyFile } = await import("../dist/files/languages.js");
  assert.deepEqual(
    await classifyFile("src/custom.foo", "class X {}", { ".foo": "c_sharp" }),
    { type: "code", language: "csharp" },
  );
  assert.deepEqual(
    await classifyFile("src/generated.cs", "public class X {}", { ".cs": "text" }),
    { type: "text" },
  );
});
