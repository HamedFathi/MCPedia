import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import test from "node:test";

const readme = fs.readFileSync("README.md", "utf8");

test("README documents every CLI command and why it exists", () => {
  for (const command of ["init", "doctor", "grammars", "index", "tree", "search", "ask", "mcp"]) {
    assert.ok(readme.includes(`### \`mcpedia ${command}\``), `missing README heading for ${command}`);
  }
  assert.match(readme, /Which command should I use\?/);
  assert.match(readme, /Why this command exists/);
});

test("README documents generic MCP identity, Claude Code setup, and absolute tree paths", () => {
  assert.match(readme, /name: my-knowledge-base/);
  assert.match(readme, /title: MyKnowledgeBase/);
  assert.match(readme, /--absolute-paths/);
  assert.match(readme, /Project root:/);
  assert.match(readme, /absolute paths outside the project root are rejected/i);
  assert.match(readme, /Claude Code MCP setup/);
  assert.match(readme, /claude mcp add --transport stdio/);
  assert.match(readme, /npx -y @modelcontextprotocol\/inspector mcpedia mcp/);
  assert.match(readme, /--cli mcpedia mcp --method tools\/list/);
  assert.match(readme, /Do \*\*not\*\* register several servers as only `mcpedia mcp`/);
});

test("README explains structural and recursive splitting algorithms", () => {
  assert.match(readme, /Tree-sitter structural strategy/);
  assert.match(readme, /Recursive token-aware text strategy/);
  assert.match(readme, /Choose the first useful separator/);
  assert.match(readme, /Greedily merge small pieces/);
  assert.match(readme, /Carry overlap forward/);
  assert.match(readme, /individual characters as the final fallback/);
});

test("README explains recommended low-signal exclusions without disabling gitignore rules", () => {
  assert.match(readme, /Why MCPedia excludes metadata and generated files by default/);
  assert.match(readme, /The `\.gitignore` file itself is not embedded/);
  assert.match(readme, /package-lock\.json/);
  assert.match(readme, /\.env\.example remains indexable/);
  assert.match(readme, /Every exclusion is visible in `\.rag\/config\.yaml` and is removable/);
});

test("README JSON configuration examples are valid JSON", () => {
  const blocks = [...readme.matchAll(/```json\r?\n([\s\S]*?)```/g)];
  assert.ok(blocks.length > 0);
  for (const block of blocks) {
    const line = readme.slice(0, block.index).split("\n").length;
    assert.doesNotThrow(() => JSON.parse(block[1]), `JSON example at README line ${line} must parse`);
  }
});

test("README npm commands exist in the installed npm", () => {
  const commands = new Set([...readme.matchAll(/^npm ([a-z]+)\b/gm)].map((match) => match[1]));
  assert.ok(commands.size > 0);
  for (const command of commands) {
    const result = spawnSync(`npm ${command} --help`, { shell: true, encoding: "utf8" });
    assert.equal(result.status, 0, `npm ${command}: ${result.stderr}`);
  }
});
