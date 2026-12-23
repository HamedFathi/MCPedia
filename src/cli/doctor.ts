import { existsSync } from "node:fs";
import { loadLanguagePack } from "../chunking/treeSitterLoader.js";
import { McpediaError } from "../core/errors.js";
import { logger } from "../core/logger.js";
import {
  ensureTreeSitterWindowsBindingReady,
  nativeRepairBackupPath,
} from "../native/treeSitterWindowsRepair.js";

export interface DoctorOptions {
  checkOnly?: boolean;
}

/** Diagnose and, when safe, repair the Tree-sitter Windows x64 native binding. */
export async function doctorCommand(options: DoctorOptions = {}): Promise<void> {
  process.stdout.write(`Node: ${process.version}\n`);
  process.stdout.write(`Runtime: ${process.platform}-${process.arch}\n`);
  process.stdout.write(`Executable: ${process.execPath}\n`);

  const report = ensureTreeSitterWindowsBindingReady({
    checkOnly: options.checkOnly,
    forceValidation: !options.checkOnly,
  });

  process.stdout.write(`Native repair status: ${report.status}\n`);
  process.stdout.write(`${report.message}\n`);
  for (const entry of report.inspected) {
    const version = entry.packageVersion ? `@${entry.packageVersion}` : "";
    process.stdout.write(
      `- ${entry.packageName}${version}: ${entry.state}\n  ${entry.file}\n  imports: ${entry.imports.join(", ")}\n`,
    );
  }
  for (const backup of report.backupFiles) {
    process.stdout.write(`Backup: ${backup}\n`);
  }
  if (report.validation?.attempted) {
    process.stdout.write(`Validation: ${report.validation.ok ? "passed" : "failed"}\n`);
    if (report.validation.stdout) process.stdout.write(`${report.validation.stdout}\n`);
    if (report.validation.stderr) process.stderr.write(`${report.validation.stderr}\n`);
  }

  if (report.status === "failed") {
    // An earlier run may have left a backup, so check the disk, not only this report.
    const hasBackup = report.inspected.some((entry) => existsSync(nativeRepairBackupPath(entry.file)));
    throw new McpediaError("Tree-sitter native runtime diagnostics failed.", {
      hint:
        (hasBackup ? "Keep the .mcpedia-node-dll.original backup files. " : "") +
        "Reinstall dependencies if needed, then run `mcpedia doctor` again.",
    });
  }

  if (options.checkOnly) {
    if (report.status === "would-patch") {
      logger.info("Run `mcpedia doctor` without --check-only to apply and validate the guarded repair.");
    }
    return;
  }

  try {
    const pack = await loadLanguagePack();
    if (!pack.hasLanguage("csharp")) {
      throw new Error("The language catalog did not contain csharp.");
    }
    logger.success("Tree-sitter language-pack runtime loaded successfully.");
  } catch (error) {
    throw new McpediaError("Tree-sitter package still could not be loaded.", {
      hint: error instanceof Error ? error.message : String(error),
    });
  }
}
