import pg, { type Pool, type PoolClient, type QueryResultRow } from "pg";
import type { DbConfig, TenantContext } from "./config.js";

const { Pool: PgPool } = pg;

export interface QueryableClient {
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

export type TenantDbRunner = <T>(
  ctx: TenantContext,
  fn: (client: QueryableClient) => Promise<T>
) => Promise<T>;

export interface McpDatabase {
  pool: Pool;
  runReadOnly: TenantDbRunner;
  close(): Promise<void>;
}

export function createMcpDatabase(config: DbConfig): McpDatabase {
  const pool = new PgPool({
    connectionString: config.databaseUrl,
    max: config.poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: config.statementTimeoutMs,
  });

  const runReadOnly: TenantDbRunner = async (ctx, fn) => {
    const client: PoolClient = await pool.connect();
    try {
      // Defense in depth: PostgreSQL enforces READ ONLY alongside RLS (NOBYPASSRLS).
      await client.query("BEGIN READ ONLY");
      await client.query(
        `SELECT
           set_config('app.current_org_id',  $1, true),
           set_config('app.current_user_id', $2, true),
           set_config('app.current_role',    $3, true)`,
        [ctx.orgId, ctx.userId, ctx.role]
      );
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve original error if connection already terminated
      }
      throw err;
    } finally {
      client.release();
    }
  };

  return {
    pool,
    runReadOnly,
    close: () => pool.end(),
  };
}
