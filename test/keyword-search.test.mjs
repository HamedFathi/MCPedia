import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { configSchema } from "../dist/config/schema.js";
import { resolveRagPaths } from "../dist/core/paths.js";
import { LanceStore } from "../dist/store/lance.js";

test("hybrid search ranks the chunk containing an exact identifier first regardless of identifier length", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mcpedia-keyword-search-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = configSchema.parse({ embedding: { dimension: 2 } });
  const store = await LanceStore.create(resolveRagPaths(root), config);
  t.after(() => store.close());

  const shortName = "returnsEmptyPageWhenOffsetExceedsCount";
  const longName = "shouldReturnAnEmptyPageWhenOffsetExceedsCount";
  const row = (id, text, vector) => ({
    id, text, vector, path: `${id}.ts`, language: "typescript", strategy: "text", symbol: "", startLine: 1, endLine: 1,
  });
  await store.addRows([
    row("nearest", "export const unrelated = true;", [1, 0]),
    row("short", `function ${shortName}() {}`, [0.9, 0.1]),
    row("long", `function ${longName}() {}`, [0.9, 0.1]),
  ]);
  await store.finalizeIndexes(3);

  const first = async (query) => (await store.hybridSearch(query, [1, 0], 1))[0].id;
  assert.equal(await first(shortName), "short");
  assert.equal(await first(longName), "long");
});
