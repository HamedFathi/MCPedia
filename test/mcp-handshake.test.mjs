import { execFileSync } from "node:child_process";
import test from "node:test";

test("MCP stdio handshake advertises unique project identity and labeled tools", () => {
  execFileSync(process.execPath, ["test/mcp-handshake-child.mjs"], {
    cwd: process.cwd(),
    stdio: "inherit",
    timeout: 30_000,
  });
});
