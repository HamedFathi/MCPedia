import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { extractDocumentText } from "../dist/files/documentText.js";

test("legacy Office conversion failure reports the soffice error", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-legacy-office-"));
  const originalPath = process.env.PATH;
  try {
    // An installed soffice that starts and then fails to convert the file.
    if (process.platform === "win32") {
      fs.copyFileSync(path.join(process.env.SystemRoot, "System32", "where.exe"), path.join(root, "soffice.exe"));
    } else {
      fs.writeFileSync(path.join(root, "soffice"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    }
    const absPath = path.join(root, "report.doc");
    fs.writeFileSync(absPath, "legacy document");
    process.env.PATH = root;

    await assert.rejects(extractDocumentText({ absPath, relPath: "report.doc" }), (error) => {
      assert.match(error.message, /Command failed: .*soffice/);
      return true;
    });
  } finally {
    process.env.PATH = originalPath;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
