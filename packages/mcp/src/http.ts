#!/usr/bin/env node
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  loadDbConfig,
  loadHttpServerConfig,
  resolveBearerTenantContext,
} from "./config.js";
import { createMcpDatabase } from "./db.js";
import { createSeoMcpServer } from "./server.js";

class BodyTooLargeError extends Error {}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>
): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new BodyTooLargeError("Request body exceeds maximum size."));
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (chunks.length === 0) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(err);
      }
    });

    req.on("error", reject);
  });
}

async function main(): Promise<void> {
  const dbConfig = loadDbConfig();
  const httpConfig = loadHttpServerConfig();
  const db = createMcpDatabase(dbConfig);

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];

    if (urlPath === "/health" && req.method === "GET") {
      sendJson(res, 200, { status: "ok", service: "seo-mcp-http" });
      return;
    }

    if (urlPath !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    // DNS rebinding / browser cross-origin guard
    const origin = req.headers.origin;
    if (origin && !httpConfig.allowedOrigins.has(origin)) {
      sendJson(res, 403, { error: "Origin not allowed" });
      return;
    }

    // Constant-time server-side bearer token resolution (ignores untrusted role/org headers)
    const tenantCtx = resolveBearerTenantContext(
      req.headers.authorization,
      httpConfig.tokenRegistry
    );
    if (!tenantCtx) {
      sendJson(res, 401, {
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized" },
        id: null,
      });
      return;
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      sendJson(res, 405, {
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed in stateless mode" },
        id: null,
      });
      return;
    }

    let parsedBody: unknown;
    try {
      parsedBody = await readJsonBody(req, httpConfig.maxBodyBytes);
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        sendJson(res, 413, { error: "Payload too large" });
        return;
      }
      sendJson(res, 400, {
        jsonrpc: "2.0",
        error: { code: -32700, message: "Parse error" },
        id: null,
      });
      return;
    }

    const mcpServer = createSeoMcpServer(db.runReadOnly, tenantCtx);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on("close", () => {
      void transport.close();
      void mcpServer.close();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      console.error("[mcp:http] Request error:", err);
      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  server.listen(httpConfig.port, httpConfig.host, () => {
    console.error(
      `[mcp:http] Listening on http://${httpConfig.host}:${httpConfig.port}/mcp (stateless, readOnly=true)`
    );
  });

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[mcp:http] Fatal startup error:", err);
  process.exit(1);
});
