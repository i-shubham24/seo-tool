import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema.js';
import type { AppRole } from './schema.js';

export type DbSchema = typeof schema;
export type Database = NodePgDatabase<DbSchema>;

export interface TenantContext {
  orgId: string;
  userId: string;
  role: AppRole;
}

let adminPool: Pool | null = null;
let appPool: Pool | null = null;

function getGuardedPool(
  existing: Pool | null,
  assign: (pool: Pool) => void,
  envVar: 'DATABASE_URL' | 'DATABASE_MIGRATION_URL',
  max: number
): Pool {
  if (existing) return existing;
  const connectionString = process.env[envVar];
  if (connectionString) {
    const pool = new Pool({ connectionString, max });
    assign(pool);
    return pool;
  }
  const lazyPool = new Pool({ max });
  const throwMissing = () => {
    throw new Error(`${envVar} is not set`);
  };
  lazyPool.connect = throwMissing as Pool['connect'];
  lazyPool.query = throwMissing as Pool['query'];
  return lazyPool;
}

function getAdminPool(): Pool {
  return getGuardedPool(
    adminPool,
    (p) => {
      adminPool = p;
    },
    'DATABASE_MIGRATION_URL',
    10
  );
}

function getAppPool(): Pool {
  return getGuardedPool(
    appPool,
    (p) => {
      appPool = p;
    },
    'DATABASE_URL',
    20
  );
}

/**
 * Privileged DB client (seo_migrator) for migrations, seeds, and background
 * system workers only. Never use inside web request handlers.
 */
export function getAdminDb(): Database {
  return drizzle(getAdminPool(), { schema });
}

/**
 * Executes a callback inside a PostgreSQL transaction using the restricted
 * `seo_app_user` (NOBYPASSRLS) role with transaction-local (`SET LOCAL`)
 * tenant context variables bound via `set_config(..., true)`.
 */
export async function withTenantContext<T>(
  ctx: TenantContext,
  fn: (tx: Database) => Promise<T>
): Promise<T> {
  const db = drizzle(getAppPool(), { schema });
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_org_id', ${ctx.orgId}, true),
                 set_config('app.current_user_id', ${ctx.userId}, true),
                 set_config('app.current_role', ${ctx.role}, true)`
    );
    return fn(tx as unknown as Database);
  });
}

/**
 * Non-tenant DB client using `seo_app_user` for Zone 0 (Better Auth) and
 * Zone B (global shared caches) outside of a tenant-scoped transaction.
 */
export function getAppDb(): Database {
  return drizzle(getAppPool(), { schema });
}

export async function closeDbPools(): Promise<void> {
  await Promise.all([
    adminPool?.end() ?? Promise.resolve(),
    appPool?.end() ?? Promise.resolve(),
  ]);
  adminPool = null;
  appPool = null;
}
