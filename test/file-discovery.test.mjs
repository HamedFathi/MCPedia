import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { filesSchema } from "../dist/config/schema.js";
import { discoverFiles } from "../dist/files/walker.js";

function write(root, relativePath, content = "content\n") {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

test("recommended file defaults exclude low-signal metadata while keeping meaningful project files", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-discovery-"));
  try {
    write(root, "src/app.ts", "export const answer = 42;\n");
    write(root, "README.md", "# Project\n");
    write(root, "package.json", '{"name":"sample"}\n');
    write(root, "Project.csproj", "<Project />\n");
    write(root, ".github/workflows/ci.yml", "name: CI\n");
    write(root, ".env.example", "API_URL=http://localhost\n");

    write(root, ".git/HEAD", "ref: refs/heads/main\n");
    write(root, ".gitignore", "ignored-by-git.txt\n");
    write(root, ".gitattributes", "* text=auto\n");
    write(root, ".dockerignore", "node_modules\n");
    write(root, "ignored-by-git.txt", "ignored\n");
    write(root, "package-lock.json", '{"lockfileVersion":3}\n');
    write(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    write(root, ".env", "SECRET=do-not-index\n");
    write(root, ".npmrc", "//registry.example/:_authToken=secret\n");
    write(root, "dist/bundle.js", "generated\n");
    write(root, "obj/project.assets.json", "{}\n");
    write(root, "coverage/report.txt", "generated\n");
    write(root, "logs/app.log", "noise\n");
    write(root, "web/app.min.js", "minified\n");
    write(root, "web/app.js.map", "{}\n");
    write(root, "node_modules/pkg/index.js", "vendor\n");

    const files = await discoverFiles(root, filesSchema.parse({}));
    const relativePaths = files.map((file) => file.relPath.replaceAll("\\", "/"));

    for (const expected of [
      "src/app.ts",
      "README.md",
      "package.json",
      "Project.csproj",
      ".github/workflows/ci.yml",
      ".env.example",
    ]) {
      assert.ok(relativePaths.includes(expected), `expected meaningful file to remain indexable: ${expected}`);
    }

    for (const excluded of [
      ".gitignore",
      ".gitattributes",
      ".dockerignore",
      "ignored-by-git.txt",
      "package-lock.json",
      "pnpm-lock.yaml",
      ".env",
      ".npmrc",
      "dist/bundle.js",
      "obj/project.assets.json",
      "coverage/report.txt",
      "logs/app.log",
      "web/app.min.js",
      "web/app.js.map",
      "node_modules/pkg/index.js",
    ]) {
      assert.ok(!relativePaths.includes(excluded), `expected default exclusion: ${excluded}`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("default excludes skip every standard OpenSSH private key name and the Git credential store", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-discovery-"));
  try {
    const credentials = ["ssh/id_dsa", "ssh/id_ecdsa", "ssh/id_ecdsa_sk", "ssh/id_ed25519_sk", ".git-credentials"];
    for (const credential of credentials) write(root, credential, "secret\n");
    write(root, "src/app.ts", "export const answer = 42;\n");

    const files = await discoverFiles(root, filesSchema.parse({}));

    assert.deepEqual(files.map((file) => file.relPath), ["src/app.ts"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("default excludes skip credential files whose names use uppercase letters", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-discovery-"));
  try {
    const credentials = ["config/.ENV", "certs/server.PEM", "certs/SERVER.KEY", "certs/client.PFX"];
    for (const credential of credentials) write(root, credential, "secret\n");
    write(root, "src/app.ts", "export const answer = 42;\n");

    const files = await discoverFiles(root, filesSchema.parse({}));

    assert.deepEqual(files.map((file) => file.relPath), ["src/app.ts"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function denyDirectoryListing(directory) {
  if (process.platform === "win32") {
    execFileSync("icacls", [directory, "/deny", "*S-1-1-0:(RD)"], { stdio: "ignore" });
    return () => execFileSync("icacls", [directory, "/remove:d", "*S-1-1-0"], { stdio: "ignore" });
  }
  fs.chmodSync(directory, 0o000);
  return () => fs.chmodSync(directory, 0o755);
}

test("discovery skips an unreadable directory that .gitignore ignores", {
  skip: process.getuid?.() === 0 ? "root bypasses directory permissions" : false,
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-discovery-"));
  let restore = () => {};
  try {
    write(root, "src/app.ts", "export const answer = 42;\n");
    write(root, "pgdata/base.txt", "database\n");
    write(root, ".gitignore", "pgdata/\n");
    restore = denyDirectoryListing(path.join(root, "pgdata"));

    const files = await discoverFiles(root, filesSchema.parse({}));
    assert.deepEqual(files.map((file) => file.relPath), ["src/app.ts"]);
  } finally {
    restore();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("discovery skips an unreadable directory that files.exclude excludes", {
  skip: process.getuid?.() === 0 ? "root bypasses directory permissions" : false,
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-discovery-"));
  let restore = () => {};
  try {
    write(root, "src/app.ts", "export const answer = 42;\n");
    write(root, "pgdata/base.txt", "database\n");
    restore = denyDirectoryListing(path.join(root, "pgdata"));

    const files = await discoverFiles(root, filesSchema.parse({ exclude: ["pgdata/**"] }));
    assert.deepEqual(files.map((file) => file.relPath), ["src/app.ts"]);
  } finally {
    restore();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("discovery applies a nested .gitignore inside a followed directory link", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-discovery-"));
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-shared-"));
  try {
    write(shared, ".gitignore", "private.txt\n");
    write(shared, "public.ts", "export const answer = 42;\n");
    write(shared, "private.txt", "not for indexing\n");
    fs.symlinkSync(shared, path.join(root, "shared"), "junction");

    const files = await discoverFiles(root, filesSchema.parse({ followSymlinks: true }));
    assert.deepEqual(files.map((file) => file.relPath), ["shared/public.ts"]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(shared, { recursive: true, force: true });
  }
});
