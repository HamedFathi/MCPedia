import { resolveRagPaths, requireInitialized } from "../core/paths.js";
import { loadConfig } from "../config/loader.js";
import { startMcpServer } from "../mcp/server.js";

export async function mcpCommand(options: { root?: string } = {}): Promise<void> {
  const paths = resolveRagPaths(options.root);
  requireInitialized(paths);
  const cfg = loadConfig(paths);
  await startMcpServer(paths, cfg); // runs until the client disconnects
}
