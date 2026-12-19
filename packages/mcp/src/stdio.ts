#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadDbConfig, loadStdioTenantContext } from "./config.js";
import { createMcpDatabase } from "./db.js";
import { createSeoMcpServer } from "./server.js";

async function main(): Promise<void> {
  const dbConfig = loadDbConfig();
  const tenantCtx = loadStdioTenantContext();
  const db = createMcpDatabase(dbConfig);
  const server = createSeoMcpServer(db.runReadOnly, tenantCtx);
  const transport = new StdioServerTransport();

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      await server.close();
      await db.close();
    } catch (err) {
      console.error("[mcp:stdio] Shutdown error:", err);
    }
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await server.connect(transport);
  console.error(
    `[mcp:stdio] Ready (org=${tenantCtx.orgId}, role=${tenantCtx.role}, readOnly=true)`
  );
}

main().catch((err) => {
  console.error("[mcp:stdio] Fatal startup error:", err);
  process.exit(1);
});
