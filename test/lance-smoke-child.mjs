import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { LanceStore } from "../dist/store/lance.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-test-"));
let store;

try {
  const paths = resolveRagPaths(root);
  fs.mkdirSync(paths.ragDir, { recursive: true });
  const config = configSchema.parse({
    embedding: { dimension: 3 },
    search: { createVectorIndexThreshold: 10_000 },
  });

  store = await LanceStore.create(paths, config);
  await store.addRows([
    {
      id: "auth",
      text: "JWT authentication and token validation middleware",
      vector: [1, 0, 0],
      path: "src/auth.ts",
      language: "typescript",
      strategy: "text",
      symbol: "validateToken",
      startLine: 1,
      endLine: 4,
    },
    {
      id: "db",
      text: "Database pool and connection management",
      vector: [0, 1, 0],
      path: "src/db.ts",
      language: "typescript",
      strategy: "text",
      symbol: "connect",
      startLine: 1,
      endLine: 4,
    },
  ]);
  await store.finalizeIndexes(2);

  const hits = await store.hybridSearch("JWT token", [1, 0, 0], 1);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].path, "src/auth.ts");
  assert.equal(Number.isFinite(hits[0].score), true);
  process.exitCode = 0;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  store?.close();
  fs.rmSync(root, { recursive: true, force: true });
  // LanceDB can keep native runtime handles alive after first initialization.
  // This is an isolated smoke-test process, so terminate after cleanup.
  process.exit(process.exitCode ?? 0);
}
