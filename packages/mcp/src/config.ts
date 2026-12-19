import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const TenantRoleSchema = z.enum([
  "agency_super_admin",
  "agency_analyst",
  "client_admin",
  "client_viewer",
]);
export type TenantRole = z.infer<typeof TenantRoleSchema>;

export const TenantContextSchema = z.object({
  orgId: z.string().min(1),
  userId: z.string().min(1),
  role: TenantRoleSchema,
});
export type TenantContext = z.infer<typeof TenantContextSchema>;

export const HttpTokenRegistrySchema = z.record(
  z.string().min(16, "MCP bearer tokens should be at least 16 characters"),
  TenantContextSchema
);
export type HttpTokenRegistry = z.infer<typeof HttpTokenRegistrySchema>;

export interface DbConfig {
  databaseUrl: string;
  poolMax: number;
  statementTimeoutMs: number;
}

export function loadDbConfig(env: NodeJS.ProcessEnv = process.env): DbConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      "Missing DATABASE_URL (must point to restricted read/write runtime role seo_app_user, NOBYPASSRLS)."
    );
  }

  const migrationUrl = env.DATABASE_MIGRATION_URL?.trim();
  if (migrationUrl && migrationUrl === databaseUrl) {
    throw new Error(
      "Refusing to start MCP server: DATABASE_URL matches DATABASE_MIGRATION_URL. Connect strictly as seo_app_user."
    );
  }

  // Additional safety guard against accidentally passing the migrator role in DATABASE_URL
  try {
    const parsed = new URL(databaseUrl);
    const username = decodeURIComponent(parsed.username);
    if (username === "seo_migrator" || username === "postgres") {
      throw new Error(
        `Refusing to start MCP server with privileged DB role "${username}". Use seo_app_user (NOBYPASSRLS).`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Refusing to start")) {
      throw err;
    }
    throw new Error("DATABASE_URL is not a valid PostgreSQL connection URL.");
  }

  const poolMax = Math.max(1, Math.min(20, Number(env.MCP_DB_POOL_MAX ?? 5)));
  const statementTimeoutMs = Math.max(
    1000,
    Math.min(30_000, Number(env.MCP_DB_STATEMENT_TIMEOUT_MS ?? 8000))
  );

  return { databaseUrl, poolMax, statementTimeoutMs };
}

export function loadStdioTenantContext(
  env: NodeJS.ProcessEnv = process.env
): TenantContext {
  return TenantContextSchema.parse({
    orgId: env.MCP_ORG_ID?.trim(),
    userId: env.MCP_USER_ID?.trim(),
    role: env.MCP_ROLE?.trim(),
  });
}

export interface HttpServerConfig {
  host: string;
  port: number;
  maxBodyBytes: number;
  allowedOrigins: Set<string>;
  tokenRegistry: HttpTokenRegistry;
}

export function loadHttpServerConfig(
  env: NodeJS.ProcessEnv = process.env
): HttpServerConfig {
  const host = env.MCP_HTTP_HOST?.trim() || "127.0.0.1";
  const port = Number(env.MCP_HTTP_PORT ?? 3100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid MCP_HTTP_PORT: "${env.MCP_HTTP_PORT}".`);
  }

  const allowedOrigins = new Set(
    (env.MCP_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );

  let tokenRegistry: HttpTokenRegistry;

  if (env.MCP_HTTP_TOKENS_JSON?.trim()) {
    const rawParsed: unknown = JSON.parse(env.MCP_HTTP_TOKENS_JSON);
    tokenRegistry = HttpTokenRegistrySchema.parse(rawParsed);
    if (Object.keys(tokenRegistry).length === 0) {
      throw new Error("MCP_HTTP_TOKENS_JSON must define at least one bearer token.");
    }
  } else {
    const singleToken = env.MCP_AUTH_TOKEN?.trim();
    if (!singleToken || singleToken.length < 16) {
      throw new Error(
        "Configure either MCP_HTTP_TOKENS_JSON or MCP_AUTH_TOKEN (min 16 chars) plus MCP_ORG_ID, MCP_USER_ID, and MCP_ROLE."
      );
    }
    tokenRegistry = {
      [singleToken]: loadStdioTenantContext(env),
    };
  }

  return {
    host,
    port,
    maxBodyBytes: 1_048_576, // 1 MiB
    allowedOrigins,
    tokenRegistry,
  };
}

function sha256Bytes(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Constant-time bearer lookup hashed to fixed 32-byte digests so neither
 * token bytes nor token length leak via timing.
 */
export function resolveBearerTenantContext(
  authorizationHeader: string | undefined,
  tokenRegistry: HttpTokenRegistry
): TenantContext | null {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match?.[1]) return null;

  const candidateDigest = sha256Bytes(match[1]);
  let matched: TenantContext | null = null;

  for (const [token, context] of Object.entries(tokenRegistry)) {
    const expectedDigest = sha256Bytes(token);
    if (timingSafeEqual(candidateDigest, expectedDigest)) {
      matched = context;
    }
  }

  return matched;
}
