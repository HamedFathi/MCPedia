import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

const MAIN_PACKAGE = "@xberg-io/tree-sitter-language-pack";
const WINDOWS_X64_PACKAGE = "@xberg-io/tree-sitter-language-pack-win32-x64-msvc";
const WINDOWS_X64_BINARY = "ts-pack-core-node.win32-x64-msvc.node";
const CLEAN_BACKUP_SUFFIX = ".mcpedia-node-dll.original";

const IMAGE_FILE_MACHINE_AMD64 = 0x8664;
const PE32_PLUS_MAGIC = 0x20b;
const IMPORT_DIRECTORY_INDEX = 1;
const IMPORT_DESCRIPTOR_SIZE = 20;
const MAX_IMPORT_DESCRIPTORS = 4096;
const MAX_DLL_NAME_BYTES = 260;

export interface PeImportEntry {
  name: string;
  nameOffset: number;
}

export interface BindingInspection {
  file: string;
  packageName: string;
  packageVersion?: string;
  imports: string[];
  state: "needs-patch" | "already-patched" | "unrelated";
}

export type NativeRepairStatus =
  | "not-applicable"
  | "disabled"
  | "not-needed"
  | "would-patch"
  | "patched"
  | "failed";

export interface NativeRepairReport {
  status: NativeRepairStatus;
  message: string;
  packageEntry?: string;
  inspected: BindingInspection[];
  patchedFiles: string[];
  backupFiles: string[];
  validation?: {
    attempted: boolean;
    ok: boolean;
    stdout: string;
    stderr: string;
  };
}

export interface NativeRepairOptions {
  /** Inspect without modifying files. */
  checkOnly?: boolean;
  /** Validate even when the binaries were already patched. */
  forceValidation?: boolean;
  /** Test hook. Normal callers should not override runtime properties. */
  platform?: NodeJS.Platform;
  /** Test hook. Normal callers should not override runtime properties. */
  arch?: string;
  /** Test hook. Normal callers should not override the Node executable. */
  execPath?: string;
}

interface CandidateBinding {
  file: string;
  packageName: string;
  packageVersion?: string;
}

interface PatchedFile {
  file: string;
  backup: string;
}

/**
 * Parse the PE import directory and return every imported DLL name together
 * with its exact file offset. This prevents an unsafe global byte replacement.
 */
export function inspectPeImports(bytes: Buffer): PeImportEntry[] {
  requireRange(bytes, 0, 0x40, "DOS header");
  if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
    throw new Error("Native binary is not a PE file (missing MZ header).");
  }

  const peOffset = bytes.readUInt32LE(0x3c);
  requireRange(bytes, peOffset, 24, "PE header");
  if (
    bytes[peOffset] !== 0x50 ||
    bytes[peOffset + 1] !== 0x45 ||
    bytes[peOffset + 2] !== 0 ||
    bytes[peOffset + 3] !== 0
  ) {
    throw new Error("Native binary is not a valid PE file (missing PE signature).");
  }

  const coffOffset = peOffset + 4;
  const machine = bytes.readUInt16LE(coffOffset);
  if (machine !== IMAGE_FILE_MACHINE_AMD64) {
    throw new Error(`Expected an x64 PE binary, found machine 0x${machine.toString(16)}.`);
  }

  const numberOfSections = bytes.readUInt16LE(coffOffset + 2);
  const optionalHeaderSize = bytes.readUInt16LE(coffOffset + 16);
  const optionalOffset = coffOffset + 20;
  requireRange(bytes, optionalOffset, optionalHeaderSize, "PE optional header");

  const optionalMagic = bytes.readUInt16LE(optionalOffset);
  if (optionalMagic !== PE32_PLUS_MAGIC) {
    throw new Error(`Expected a PE32+ binary, found optional-header magic 0x${optionalMagic.toString(16)}.`);
  }

  const sizeOfHeaders = bytes.readUInt32LE(optionalOffset + 60);
  const dataDirectoryOffset = optionalOffset + 112;
  const importDirectoryOffset = dataDirectoryOffset + IMPORT_DIRECTORY_INDEX * 8;
  requireRange(bytes, importDirectoryOffset, 8, "PE import data directory");
  const importRva = bytes.readUInt32LE(importDirectoryOffset);
  const importSize = bytes.readUInt32LE(importDirectoryOffset + 4);
  if (importRva === 0 || importSize === 0) return [];

  const sectionTableOffset = optionalOffset + optionalHeaderSize;
  const sections = [] as Array<{
    virtualAddress: number;
    virtualSize: number;
    rawSize: number;
    rawOffset: number;
  }>;

  for (let i = 0; i < numberOfSections; i++) {
    const sectionOffset = sectionTableOffset + i * 40;
    requireRange(bytes, sectionOffset, 40, `PE section ${i}`);
    sections.push({
      virtualSize: bytes.readUInt32LE(sectionOffset + 8),
      virtualAddress: bytes.readUInt32LE(sectionOffset + 12),
      rawSize: bytes.readUInt32LE(sectionOffset + 16),
      rawOffset: bytes.readUInt32LE(sectionOffset + 20),
    });
  }

  const rvaToOffset = (rva: number): number => {
    if (rva < sizeOfHeaders) {
      requireRange(bytes, rva, 1, "PE header RVA");
      return rva;
    }
    for (const section of sections) {
      const span = Math.max(section.virtualSize, section.rawSize);
      if (rva >= section.virtualAddress && rva < section.virtualAddress + span) {
        const offset = section.rawOffset + (rva - section.virtualAddress);
        requireRange(bytes, offset, 1, "PE section RVA");
        return offset;
      }
    }
    throw new Error(`Could not map PE RVA 0x${rva.toString(16)} to a file offset.`);
  };

  const descriptorStart = rvaToOffset(importRva);
  const descriptorLimit = Math.min(
    MAX_IMPORT_DESCRIPTORS,
    Math.max(1, Math.ceil(importSize / IMPORT_DESCRIPTOR_SIZE) + 1),
  );
  const imports: PeImportEntry[] = [];

  for (let i = 0; i < descriptorLimit; i++) {
    const descriptorOffset = descriptorStart + i * IMPORT_DESCRIPTOR_SIZE;
    requireRange(bytes, descriptorOffset, IMPORT_DESCRIPTOR_SIZE, "PE import descriptor");

    const originalFirstThunk = bytes.readUInt32LE(descriptorOffset);
    const timeDateStamp = bytes.readUInt32LE(descriptorOffset + 4);
    const forwarderChain = bytes.readUInt32LE(descriptorOffset + 8);
    const nameRva = bytes.readUInt32LE(descriptorOffset + 12);
    const firstThunk = bytes.readUInt32LE(descriptorOffset + 16);

    if (
      originalFirstThunk === 0 &&
      timeDateStamp === 0 &&
      forwarderChain === 0 &&
      nameRva === 0 &&
      firstThunk === 0
    ) {
      break;
    }
    if (nameRva === 0) continue;

    const nameOffset = rvaToOffset(nameRva);
    imports.push({ name: readAsciiCString(bytes, nameOffset), nameOffset });
  }

  return imports;
}

/**
 * Patch only PE import-table entries named exactly `node.dll`. The replacement
 * `node.exe` is the same byte length, so no PE offsets or checksums move.
 */
export function patchNodeDllImportBuffer(bytes: Buffer): {
  bytes: Buffer;
  replacements: number;
  alreadyPatched: boolean;
  importsBefore: string[];
  importsAfter: string[];
} {
  const importsBeforeEntries = inspectPeImports(bytes);
  const importsBefore = importsBeforeEntries.map((entry) => entry.name);
  const nodeDllEntries = importsBeforeEntries.filter(
    (entry) => entry.name.toLowerCase() === "node.dll",
  );
  const alreadyPatched = importsBefore.some((name) => name.toLowerCase() === "node.exe");

  if (nodeDllEntries.length > 0 && alreadyPatched) {
    throw new Error("PE import table contains both node.dll and node.exe; refusing an ambiguous patch.");
  }

  if (nodeDllEntries.length === 0) {
    return {
      bytes: Buffer.from(bytes),
      replacements: 0,
      alreadyPatched,
      importsBefore,
      importsAfter: importsBefore,
    };
  }

  const patched = Buffer.from(bytes);
  const replacement = Buffer.from("node.exe", "ascii");
  for (const entry of nodeDllEntries) {
    requireRange(patched, entry.nameOffset, replacement.length + 1, "node.dll import name");
    const original = patched.subarray(entry.nameOffset, entry.nameOffset + replacement.length);
    if (original.toString("ascii").toLowerCase() !== "node.dll") {
      throw new Error("PE import entry changed while preparing the patch.");
    }
    replacement.copy(patched, entry.nameOffset);
  }

  const importsAfter = inspectPeImports(patched).map((entry) => entry.name);
  if (importsAfter.some((name) => name.toLowerCase() === "node.dll")) {
    throw new Error("node.dll remained in the PE import table after patching.");
  }
  if (!importsAfter.some((name) => name.toLowerCase() === "node.exe")) {
    throw new Error("node.exe was not present in the PE import table after patching.");
  }

  return {
    bytes: patched,
    replacements: nodeDllEntries.length,
    alreadyPatched: false,
    importsBefore,
    importsAfter,
  };
}

/**
 * Detect and repair the published Windows x64 binding bug. The function is
 * intentionally conservative: it runs only under standard win32-x64 Node,
 * edits only the known package binaries, validates PE structure and imports,
 * preserves clean backups, replaces files atomically, and tests package load.
 */
export function ensureTreeSitterWindowsBindingReady(
  options: NativeRepairOptions = {},
): NativeRepairReport {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const execPath = options.execPath ?? process.execPath;
  const inspected: BindingInspection[] = [];
  const patchedFiles: string[] = [];
  const backupFiles: string[] = [];

  if (platform !== "win32" || arch !== "x64") {
    return {
      status: "not-applicable",
      message: `Windows x64 Tree-sitter repair is not applicable to ${platform}-${arch}.`,
      inspected,
      patchedFiles,
      backupFiles,
    };
  }

  if (process.env.MCPEDIA_DISABLE_NATIVE_REPAIR === "1") {
    return {
      status: "disabled",
      message: "Automatic native repair is disabled by MCPEDIA_DISABLE_NATIVE_REPAIR=1.",
      inspected,
      patchedFiles,
      backupFiles,
    };
  }

  if (path.basename(execPath).toLowerCase() !== "node.exe") {
    return {
      status: "failed",
      message:
        `The Tree-sitter Windows repair supports the standard Node host only; ` +
        `the current executable is ${execPath}.`,
      inspected,
      patchedFiles,
      backupFiles,
    };
  }

  let packageEntry: string;
  try {
    packageEntry = require.resolve(MAIN_PACKAGE);
  } catch (error) {
    return {
      status: "failed",
      message: `Could not resolve ${MAIN_PACKAGE}: ${errorMessage(error)}`,
      inspected,
      patchedFiles,
      backupFiles,
    };
  }

  const candidates = findCandidateBindings(packageEntry);
  if (candidates.length === 0) {
    return {
      status: "failed",
      message:
        `No ${WINDOWS_X64_BINARY} file was found beside ${MAIN_PACKAGE} or in its Windows optional dependency.`,
      packageEntry,
      inspected,
      patchedFiles,
      backupFiles,
    };
  }

  try {
    for (const candidate of candidates) {
      const bytes = readFileSync(candidate.file);
      const patch = patchNodeDllImportBuffer(bytes);
      const imports = patch.importsBefore;
      const state: BindingInspection["state"] =
        patch.replacements > 0
          ? "needs-patch"
          : patch.alreadyPatched
            ? "already-patched"
            : "unrelated";
      inspected.push({ ...candidate, imports, state });
    }
  } catch (error) {
    return {
      status: "failed",
      message: `Could not safely inspect the Windows Tree-sitter binding: ${errorMessage(error)}`,
      packageEntry,
      inspected,
      patchedFiles,
      backupFiles,
    };
  }

  const needsPatch = inspected.filter((entry) => entry.state === "needs-patch");
  if (options.checkOnly && needsPatch.length > 0) {
    return {
      status: "would-patch",
      message: `Detected node.dll in ${needsPatch.length} Tree-sitter Windows binding(s).`,
      packageEntry,
      inspected,
      patchedFiles,
      backupFiles,
    };
  }

  const patched: PatchedFile[] = [];
  try {
    for (const entry of needsPatch) {
      const original = readFileSync(entry.file);
      const patch = patchNodeDllImportBuffer(original);
      if (patch.replacements === 0) continue;

      const backup = `${entry.file}${CLEAN_BACKUP_SUFFIX}`;
      preserveCleanBackup(entry.file, backup);
      atomicReplace(entry.file, patch.bytes);
      patched.push({ file: entry.file, backup });
      patchedFiles.push(entry.file);
      backupFiles.push(backup);
    }
  } catch (error) {
    restorePatchedFiles(patched);
    return {
      status: "failed",
      message: `Failed to patch the Windows Tree-sitter binding: ${errorMessage(error)}`,
      packageEntry,
      inspected,
      patchedFiles,
      backupFiles,
    };
  }

  const shouldValidate = patched.length > 0 || options.forceValidation === true;
  if (shouldValidate) {
    const validation = validatePackageLoad(execPath, packageEntry);
    if (!validation.ok) {
      restorePatchedFiles(patched);
      return {
        status: "failed",
        message:
          patched.length > 0
            ? "The native binding patch was applied but the Tree-sitter package still failed to load; " +
              "the original binaries were restored."
            : "The Tree-sitter package failed to load. No native binding was changed.",
        packageEntry,
        inspected,
        patchedFiles,
        backupFiles,
        validation,
      };
    }

    return {
      status: patched.length > 0 ? "patched" : "not-needed",
      message:
        patched.length > 0
          ? `Patched and validated ${patched.length} Tree-sitter Windows binding(s).`
          : "Tree-sitter Windows binding is already compatible and loads successfully.",
      packageEntry,
      inspected,
      patchedFiles,
      backupFiles,
      validation,
    };
  }

  return {
    status: "not-needed",
    message:
      inspected.some((entry) => entry.state === "already-patched")
        ? "Tree-sitter Windows binding already imports node.exe."
        : "No node.dll import was found in the Tree-sitter Windows binding.",
    packageEntry,
    inspected,
    patchedFiles,
    backupFiles,
  };
}

function findCandidateBindings(packageEntry: string): CandidateBinding[] {
  const candidates: CandidateBinding[] = [];
  const primaryFile = path.join(path.dirname(packageEntry), WINDOWS_X64_BINARY);
  if (existsSync(primaryFile)) {
    candidates.push({
      file: primaryFile,
      packageName: MAIN_PACKAGE,
      packageVersion: packageVersionNear(primaryFile),
    });
  }

  try {
    const optionalEntry = require.resolve(WINDOWS_X64_PACKAGE);
    if (existsSync(optionalEntry)) {
      candidates.push({
        file: optionalEntry,
        packageName: WINDOWS_X64_PACKAGE,
        packageVersion: packageVersionNear(optionalEntry),
      });
    }
  } catch {
    // The root package may contain the local binary, so the optional package is
    // not mandatory when a usable primary file exists.
  }

  const seen = new Set<string>();
  return candidates.filter((candidate) => {
    const normalized = path.resolve(candidate.file).toLowerCase();
    if (seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

function packageVersionNear(file: string): string | undefined {
  let current = path.dirname(file);
  for (let i = 0; i < 4; i++) {
    const packageJson = path.join(current, "package.json");
    if (existsSync(packageJson)) {
      try {
        const parsed = JSON.parse(readFileSync(packageJson, "utf8")) as { version?: unknown };
        return typeof parsed.version === "string" ? parsed.version : undefined;
      } catch {
        return undefined;
      }
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

function preserveCleanBackup(file: string, backup: string): void {
  if (existsSync(backup)) return;
  copyFileSync(file, backup, 1); // COPYFILE_EXCL
}

/** Replace via rename so pnpm hardlinks are broken locally instead of mutating its store. */
function atomicReplace(file: string, bytes: Buffer): void {
  const directory = path.dirname(file);
  const base = path.basename(file);
  const temp = path.join(directory, `.${base}.mcpedia-${process.pid}-${Date.now()}.tmp`);
  const displaced = path.join(directory, `.${base}.mcpedia-${process.pid}-${Date.now()}.old`);
  const mode = statSync(file).mode;

  writeFileSync(temp, bytes, { mode });
  try {
    renameSync(file, displaced);
    try {
      renameSync(temp, file);
      rmSync(displaced, { force: true });
    } catch (error) {
      if (existsSync(file)) rmSync(file, { force: true });
      renameSync(displaced, file);
      throw error;
    }
  } finally {
    rmSync(temp, { force: true });
    rmSync(displaced, { force: true });
  }
}

function restorePatchedFiles(patched: PatchedFile[]): void {
  for (const entry of [...patched].reverse()) {
    try {
      if (!existsSync(entry.backup)) continue;
      atomicReplace(entry.file, readFileSync(entry.backup));
    } catch {
      // Preserve the original validation error. The clean backup remains next
      // to the binary for manual recovery if an antivirus locks the file.
    }
  }
}

function validatePackageLoad(
  execPath: string,
  packageEntry: string,
): NonNullable<NativeRepairReport["validation"]> {
  const child = spawnSync(
    execPath,
    [
      "-e",
      `try { require(${JSON.stringify(packageEntry)}); process.stdout.write("Native binding loaded\\n"); } ` +
        `catch (error) { console.error(error && error.stack ? error.stack : error); process.exit(1); }`,
    ],
    {
      encoding: "utf8",
      timeout: 20_000,
      windowsHide: true,
      env: { ...process.env, MCPEDIA_DISABLE_NATIVE_REPAIR: "1" },
    },
  );

  const timedOut = child.error && "code" in child.error && child.error.code === "ETIMEDOUT";
  const stderr = [child.stderr ?? "", child.error ? errorMessage(child.error) : ""]
    .filter(Boolean)
    .join("\n")
    .trim();
  return {
    attempted: true,
    ok: !timedOut && child.status === 0,
    stdout: (child.stdout ?? "").trim(),
    stderr,
  };
}

function readAsciiCString(bytes: Buffer, offset: number): string {
  requireRange(bytes, offset, 1, "PE string");
  let end = offset;
  const maxEnd = Math.min(bytes.length, offset + MAX_DLL_NAME_BYTES);
  while (end < maxEnd && bytes[end] !== 0) end++;
  if (end === maxEnd) throw new Error("Unterminated or oversized DLL name in PE import table.");
  return bytes.subarray(offset, end).toString("ascii");
}

function requireRange(bytes: Buffer, offset: number, length: number, label: string): void {
  if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0) {
    throw new Error(`Invalid ${label} range.`);
  }
  if (offset > bytes.length || length > bytes.length - offset) {
    throw new Error(`${label} extends beyond the native binary.`);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Exposed for diagnostics and tests. */
export function nativeRepairBackupPath(file: string): string {
  return `${file}${CLEAN_BACKUP_SUFFIX}`;
}

/** Exposed for diagnostics and tests. */
export function isRegularFile(file: string): boolean {
  try {
    return lstatSync(file).isFile();
  } catch {
    return false;
  }
}
