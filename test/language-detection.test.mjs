import assert from "node:assert/strict";
import test from "node:test";

import { classifyFile } from "../dist/files/languages.js";

test("files recognized by name keep their grammar when they are inside a subfolder", async () => {
  const names = ["Dockerfile", "Makefile", ".gitignore"];
  const classify = (prefix) => Promise.all(names.map((name) => classifyFile(prefix + name, "content\n")));

  const atRoot = await classify("");
  assert.deepEqual(atRoot[0], { type: "code", language: "dockerfile" });
  assert.deepEqual(await classify("services/api/"), atRoot);
});
