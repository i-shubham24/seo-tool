import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TenantContext } from "./config.js";
import type { TenantDbRunner } from "./db.js";
import { registerSeoTools } from "./tools.js";

export function createSeoMcpServer(
  runner: TenantDbRunner,
  ctx: TenantContext
): McpServer {
  const server = new McpServer({
    name: "seo-agency-readonly-mcp",
    version: "0.1.0",
  });

  registerSeoTools(server, runner, ctx);
  return server;
}
