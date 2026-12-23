import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  ensureTreeSitterWindowsBindingReady,
  inspectPeImports,
  patchNodeDllImportBuffer,
} from "../dist/native/treeSitterWindowsRepair.js";

function syntheticPe(importNames) {
  const bytes = Buffer.alloc(0x800);
  bytes.write("MZ", 0, "ascii");
  bytes.writeUInt32LE(0x80, 0x3c);

  const pe = 0x80;
  bytes.write("PE\0\0", pe, "binary");
  const coff = pe + 4;
  bytes.writeUInt16LE(0x8664, coff); // AMD64
  bytes.writeUInt16LE(1, coff + 2); // one section
  bytes.writeUInt16LE(0xf0, coff + 16); // PE32+ optional header size

  const optional = coff + 20;
  bytes.writeUInt16LE(0x20b, optional); // PE32+
  bytes.writeUInt32LE(0x200, optional + 60); // SizeOfHeaders
  bytes.writeUInt32LE(16, optional + 108); // NumberOfRvaAndSizes
  bytes.writeUInt32LE(0x1000, optional + 120); // import directory RVA
  bytes.writeUInt32LE((importNames.length + 1) * 20, optional + 124);

  const section = optional + 0xf0;
  bytes.write(".rdata\0\0", section, "binary");
  bytes.writeUInt32LE(0x500, section + 8); // virtual size
  bytes.writeUInt32LE(0x1000, section + 12); // virtual address
  bytes.writeUInt32LE(0x500, section + 16); // raw size
  bytes.writeUInt32LE(0x200, section + 20); // raw offset

  let stringOffset = 0x300;
  for (let i = 0; i < importNames.length; i++) {
    const descriptor = 0x200 + i * 20;
    const nameRva = 0x1000 + (stringOffset - 0x200);
    bytes.writeUInt32LE(1, descriptor); // non-zero OriginalFirstThunk
    bytes.writeUInt32LE(nameRva, descriptor + 12);
    bytes.writeUInt32LE(1, descriptor + 16); // non-zero FirstThunk
    bytes.write(`${importNames[i]}\0`, stringOffset, "ascii");
    stringOffset += Buffer.byteLength(importNames[i], "ascii") + 1;
  }

  return bytes;
}

test("PE import inspection finds the exact imported DLL names", () => {
  const bytes = syntheticPe(["kernel32.dll", "node.dll", "VCRUNTIME140.dll"]);
  assert.deepEqual(
    inspectPeImports(bytes).map((entry) => entry.name),
    ["kernel32.dll", "node.dll", "VCRUNTIME140.dll"],
  );
});

test("guarded repair changes only node.dll to equal-length node.exe", () => {
  const original = syntheticPe(["kernel32.dll", "node.dll", "VCRUNTIME140.dll"]);
  const result = patchNodeDllImportBuffer(original);

  assert.equal(result.replacements, 1);
  assert.equal(result.alreadyPatched, false);
  assert.deepEqual(result.importsAfter, ["kernel32.dll", "node.exe", "VCRUNTIME140.dll"]);
  assert.equal(result.bytes.length, original.length);
  assert.equal(inspectPeImports(original)[1].name, "node.dll", "input buffer must remain unchanged");
});

test("guarded repair is idempotent and refuses ambiguous imports", () => {
  const already = patchNodeDllImportBuffer(syntheticPe(["node.exe"]));
  assert.equal(already.replacements, 0);
  assert.equal(already.alreadyPatched, true);

  assert.throws(
    () => patchNodeDllImportBuffer(syntheticPe(["node.dll", "node.exe"])),
    /refusing an ambiguous patch/,
  );
});

test("automatic repair is a no-op outside Windows x64", () => {
  const report = ensureTreeSitterWindowsBindingReady({
    platform: "linux",
    arch: "x64",
    execPath: "/usr/bin/node",
  });
  assert.equal(report.status, "not-applicable");
  assert.equal(report.patchedFiles.length, 0);
});

test(
  "doctor does not claim a patch was applied when an unpatched binding lacks a runtime DLL",
  { skip: process.platform !== "win32" || process.arch !== "x64" },
  async () => {
    const repo = fileURLToPath(new URL("../", import.meta.url));
    const root = await mkdtemp(path.join(os.tmpdir(), "mcpedia-doctor-"));
    try {
      const pack = "node_modules/@xberg-io/tree-sitter-language-pack";
      const binary = "ts-pack-core-node.win32-x64-msvc.node";
      await mkdir(path.join(root, pack), { recursive: true });
      await writeFile(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
      await cp(path.join(repo, "dist"), path.join(root, "dist"), { recursive: true });
      await cp(path.join(repo, "node_modules/picocolors"), path.join(root, "node_modules/picocolors"), {
        recursive: true,
      });
      for (const file of ["package.json", "index.js", "index.mjs", "binding.cjs"]) {
        await cp(path.join(repo, pack, file), path.join(root, pack, file));
      }

      // Point the VC++ runtime import at an absent DLL, as on a machine without the redistributable.
      const bytes = await readFile(path.join(repo, pack, binary));
      const imports = inspectPeImports(bytes);
      const runtime = imports.find((entry) => entry.name.toLowerCase() === "vcruntime140.dll");
      assert.ok(runtime);
      assert.ok(!imports.some((entry) => entry.name.toLowerCase() === "node.dll"));
      bytes.write("VCRUNTIME14X.dll", runtime.nameOffset, "ascii");
      await writeFile(path.join(root, pack, binary), bytes);

      const result = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          'const { doctorCommand } = await import("./dist/cli/doctor.js"); await doctorCommand();',
        ],
        {
          cwd: root,
          encoding: "utf8",
          timeout: 30_000,
          env: { ...process.env, MCPEDIA_DISABLE_NATIVE_REPAIR: "" },
        },
      );

      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout, /Native repair status: failed/);
      assert.match(result.stdout, /Validation: failed/);
      assert.deepEqual(await readFile(path.join(root, pack, binary)), bytes);
      assert.ok(!(await readdir(path.join(root, pack))).some((name) => name.endsWith(".original")));
      assert.doesNotMatch(result.stdout, /patch was applied|binaries were restored/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
