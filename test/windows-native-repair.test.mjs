import assert from "node:assert/strict";
import test from "node:test";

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
