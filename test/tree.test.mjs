import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { filesSchema } from "../dist/config/schema.js";
import { createDefaultConfigYaml } from "../dist/config/defaults.js";
import { buildTree } from "../dist/tree/tree.js";

const files = filesSchema.parse({ respectGitignore: false });

test("tree defaults to project root with unlimited depth", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-"));
  try {
    fs.mkdirSync(path.join(root, "src", "features", "auth"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "features", "auth", "token.ts"), "export {};\n");
    fs.writeFileSync(path.join(root, "README.md"), "# Fixture\n");

    const output = await buildTree(root, files);
    assert.match(output, /^\.$/m);
    assert.match(output, /src\//);
    assert.match(output, /features\//);
    assert.match(output, /auth\//);
    assert.match(output, /token\.ts/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("tree supports a project-relative folder and optional depth limit", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-scope-"));
  try {
    fs.mkdirSync(path.join(root, "src", "deep", "nested"), { recursive: true });
    fs.mkdirSync(path.join(root, "docs"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "deep", "nested", "file.ts"), "export {};\n");
    fs.writeFileSync(path.join(root, "docs", "guide.md"), "# Guide\n");

    const scoped = await buildTree(root, files, { folderPath: "src", maxDepth: 1 });
    assert.match(scoped, /^src\/$/m);
    assert.match(scoped, /deep\//);
    assert.doesNotMatch(scoped, /nested\//);
    assert.doesNotMatch(scoped, /guide\.md/);

    await assert.rejects(() => buildTree(root, files, { folderPath: "../" }), /outside|Could not open/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("tree accepts an absolute folder inside the project and can print absolute entry paths", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-absolute-"));
  try {
    const selected = path.join(root, "src", "feature");
    fs.mkdirSync(selected, { recursive: true });
    fs.writeFileSync(path.join(selected, "service.ts"), "export {};\n");

    const output = await buildTree(root, files, {
      folderPath: selected,
      showAbsolutePaths: true,
    });

    assert.match(output, new RegExp(`Project root: ${escapeRegExp(fs.realpathSync(root))}`));
    assert.match(output, new RegExp(`Tree path: ${escapeRegExp(fs.realpathSync(selected))}`));
    assert.match(output, new RegExp(escapeRegExp(path.join(selected, "service.ts"))));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("tree rejects an absolute folder outside the indexed project", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-outside-"));
  try {
    await assert.rejects(
      () => buildTree(root, files, { folderPath: outside }),
      /outside the indexed project root/i,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test(
  "tree lists the folder contents for a folder path whose letter case differs from the name on disk",
  { skip: process.platform !== "win32" && "requires a case-insensitive file system" },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-case-"));
    try {
      fs.mkdirSync(path.join(root, "Src"));
      fs.writeFileSync(path.join(root, "Src", "service.ts"), "export {};\n");

      const output = await buildTree(root, files, { folderPath: "src" });

      assert.match(output, /service\.ts/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);

test("tree lists the contents of a linked folder when followSymlinks includes that folder in discovery", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-linked-"));
  try {
    fs.mkdirSync(path.join(root, "vault", "docs"), { recursive: true });
    fs.writeFileSync(path.join(root, "vault", "docs", "guide.md"), "# Guide\n");
    fs.symlinkSync(path.join(root, "vault", "docs"), path.join(root, "docs"), "junction");
    const following = filesSchema.parse({
      respectGitignore: false,
      followSymlinks: true,
      exclude: ["vault/**"],
    });
    assert.match(await buildTree(root, following), /docs\/\n.*guide\.md/);

    const output = await buildTree(root, following, { folderPath: "docs" });

    assert.match(output, /guide\.md/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("tree shows only the files discovered for indexing under a configured extension allow-list", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-extensions-"));
  try {
    fs.writeFileSync(path.join(root, "service.cs"), "class Service {}\n");
    fs.writeFileSync(path.join(root, "styles.css"), "body {}\n");
    const allowList = filesSchema.parse({ respectGitignore: false, extensions: [".cs"] });

    const output = await buildTree(root, allowList);

    assert.match(output, /service\.cs/);
    assert.doesNotMatch(output, /styles\.css/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("tree command rejects a blank max-depth value instead of printing a zero-depth tree", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-tree-blank-depth-"));
  try {
    fs.mkdirSync(path.join(root, ".rag"));
    fs.writeFileSync(path.join(root, ".rag", "config.yaml"), createDefaultConfigYaml(root));
    fs.writeFileSync(path.join(root, "README.md"), "# Fixture\n");

    const cli = path.resolve("dist/index.js");
    const result = spawnSync(process.execPath, [cli, "tree", "--max-depth", ""], {
      cwd: root,
      env: { ...process.env, MCPEDIA_ROOT: root },
      encoding: "utf8",
    });

    assert.equal(result.status, 1, `Expected rejection, received:\n${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /--max-depth must be a non-negative integer/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
