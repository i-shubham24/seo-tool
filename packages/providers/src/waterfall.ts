import { and, eq, gte, sql } from 'drizzle-orm';
import { getAdminDb, type Database } from '@seo/db';
import {
  apiUsageLedger,
  organization,
  type AppRole,
} from '@seo/db/schema';
import {
  BudgetExceededError,
  CircuitOpenError,
  ForbiddenRoleError,
} from './errors.js';

export type WaterfallCallerRole = AppRole | 'worker_system';

export interface CacheLookupResult<T> {
  data: T;
  fetchedAt: Date;
  expiresAt: Date;
}

export interface Tier2ExecutionResult<T> {
  provider:
    | 'openserp'
    | 'crawl4ai'
    | 'gsc'
    | 'ga4'
    | 'bing'
    | 'openpagerank'
    | 'google_suggest'
    | 'commoncrawl'
    | 'broken_link_scanner'
    | 'google_ads';
  endpoint: string;
  data: T;
  metadata?: Record<string, unknown>;
}

export interface Tier3ExecutionResult<T> {
  provider: 'dataforseo' | 'serper' | 'moz';
  endpoint: string;
  queueMode: 'standard' | 'live';
  sandbox: boolean;
  actualCostMicroUsd: number;
  data: T;
  metadata?: Record<string, unknown>;
}

export interface WaterfallOptions<T> {
  db?: Database;
  organizationId: string;
  projectId?: string | null;
  userId?: string | null;
  callerRole: WaterfallCallerRole;
  forceRefresh?: boolean;
  endpointLabel: string;
  estimatedCostMicroUsd: number;
  readCache: (db: Database) => Promise<CacheLookupResult<T> | null>;
  writeCache: (db: Database, data: T) => Promise<{ fetchedAt: Date; expiresAt: Date }>;
  runTier2?: () => Promise<Tier2ExecutionResult<T> | null>;
  runTier3?: () => Promise<Tier3ExecutionResult<T>>;
}

export interface WaterfallResult<T> {
  cacheHit: boolean;
  provider: string;
  sandbox: boolean;
  estimatedCostMicroUsd: number;
  fetchedAt: Date;
  expiresAt: Date;
  data: T;
}

function startOfCurrentUtcMonth(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
}

export async function getRemainingOrgBudgetMicroUsd(
  db: Database,
  organizationId: string
): Promise<{ budgetMicroUsd: number; spentMicroUsd: number; remainingMicroUsd: number }> {
  const monthStart = startOfCurrentUtcMonth();

  const checkWithTx = async (tx: Database) => {
    if (typeof (tx as unknown as { execute?: unknown }).execute === 'function') {
      try {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`
        );
      } catch {
        // Ignore if running against a test double without SQL execute support
      }
    }

    const [orgRow] = await tx
      .select({ monthlyApiBudgetCents: organization.monthlyApiBudgetCents })
      .from(organization)
      .where(eq(organization.id, organizationId));

    const budgetCents = orgRow?.monthlyApiBudgetCents ?? 0;
    const budgetMicroUsd = budgetCents * 10_000;

    const [spendRow] = await tx
      .select({
        spent: sql<number>`COALESCE(SUM(${apiUsageLedger.estimatedCostMicroUsd}), 0)::bigint`,
      })
      .from(apiUsageLedger)
      .where(
        and(
          eq(apiUsageLedger.organizationId, organizationId),
          gte(apiUsageLedger.createdAt, monthStart)
        )
      );

    const spentMicroUsd = Number(spendRow?.spent ?? 0);
    const remainingMicroUsd = Math.max(0, budgetMicroUsd - spentMicroUsd);
    return { budgetMicroUsd, spentMicroUsd, remainingMicroUsd };
  };

  if (typeof (db as unknown as { transaction?: unknown }).transaction === 'function') {
    return db.transaction((tx) => checkWithTx(tx as unknown as Database));
  }
  return checkWithTx(db);
}

/**
 * Strict 3-Step Cost-First Data Waterfall Orchestrator:
 * 1. Role Guard (before cache or network)
 * 2. Tier 1: Zone B Global Shared Cache ($0)
 * 3. Tier 2: Free / Self-Hosted Sidecars ($0)
 * 4. Tier 3: Budget-Gated Pay-As-You-Go APIs (Sandbox-enforced budget check)
 */
export async function runWithWaterfall<T>(
  opts: WaterfallOptions<T>
): Promise<WaterfallResult<T>> {
  const db = opts.db ?? getAdminDb();

  // 1. Role Guard FIRST (before touching cache or outbound network)
  const isAllowedRole =
    opts.callerRole === 'worker_system' ||
    opts.callerRole === 'agency_super_admin' ||
    opts.callerRole === 'agency_analyst';

  if (!isAllowedRole) {
    throw new ForbiddenRoleError(
      'Client roles have a hard $0 paid API allowance and cannot invoke waterfall lookups.'
    );
  }

  if (opts.forceRefresh && opts.callerRole !== 'agency_super_admin') {
    throw new ForbiddenRoleError(
      'Only agency_super_admin may force-refresh global caches.'
    );
  }

  // 2. Tier 1 — Zone B Global Cache ($0)
  if (!opts.forceRefresh) {
    const cached = await opts.readCache(db);
    if (cached) {
      await db.insert(apiUsageLedger).values({
        organizationId: opts.organizationId,
        projectId: opts.projectId ?? null,
        userId: opts.userId ?? null,
        provider: 'cache',
        endpoint: opts.endpointLabel,
        queueMode: 'cache',
        estimatedCostMicroUsd: 0,
        cacheHit: true,
        metadataJson: { source: 'global_cache' },
      });

      return {
        cacheHit: true,
        provider: 'cache',
        sandbox: false,
        estimatedCostMicroUsd: 0,
        fetchedAt: cached.fetchedAt,
        expiresAt: cached.expiresAt,
        data: cached.data,
      };
    }
  }

  // 3. Tier 2 — Free / Self-Hosted Sidecars ($0)
  if (opts.runTier2) {
    try {
      const tier2 = await opts.runTier2();
      if (tier2) {
        const cacheTimestamps = await opts.writeCache(db, tier2.data);
        await db.insert(apiUsageLedger).values({
          organizationId: opts.organizationId,
          projectId: opts.projectId ?? null,
          userId: opts.userId ?? null,
          provider: tier2.provider,
          endpoint: tier2.endpoint,
          queueMode: 'local',
          estimatedCostMicroUsd: 0,
          cacheHit: false,
          metadataJson: tier2.metadata ?? {},
        });

        return {
          cacheHit: false,
          provider: tier2.provider,
          sandbox: false,
          estimatedCostMicroUsd: 0,
          fetchedAt: cacheTimestamps.fetchedAt,
          expiresAt: cacheTimestamps.expiresAt,
          data: tier2.data,
        };
      }
    } catch (err) {
      // If CircuitOpenError and Tier 3 exists, fall through to Tier 3
      if (!(err instanceof CircuitOpenError) || !opts.runTier3) {
        throw err;
      }
    }
  }

  if (!opts.runTier3) {
    throw new Error(`No Tier 3 provider configured for ${opts.endpointLabel}`);
  }

  // 4. Tier 3 — Budget-Gated Pay-As-You-Go API
  // CRITICAL: Check monthly budget cap even when DATAFORSEO_ENV=sandbox!
  const { remainingMicroUsd } = await getRemainingOrgBudgetMicroUsd(
    db,
    opts.organizationId
  );
  if (remainingMicroUsd < opts.estimatedCostMicroUsd) {
    throw new BudgetExceededError(
      `Monthly API budget cap exceeded (remaining: ${remainingMicroUsd} micro-USD, required: ${opts.estimatedCostMicroUsd} micro-USD).`,
      remainingMicroUsd,
      opts.estimatedCostMicroUsd
    );
  }

  const tier3 = await opts.runTier3();
  const cacheTimestamps = await opts.writeCache(db, tier3.data);
  const recordedCost = tier3.sandbox ? 0 : tier3.actualCostMicroUsd;

  await db.insert(apiUsageLedger).values({
    organizationId: opts.organizationId,
    projectId: opts.projectId ?? null,
    userId: opts.userId ?? null,
    provider: tier3.provider,
    endpoint: tier3.endpoint,
    queueMode: tier3.queueMode,
    estimatedCostMicroUsd: recordedCost,
    cacheHit: false,
    metadataJson: {
      sandbox: tier3.sandbox,
      ...(tier3.metadata ?? {}),
    },
  });

  return {
    cacheHit: false,
    provider: tier3.provider,
    sandbox: tier3.sandbox,
    estimatedCostMicroUsd: recordedCost,
    fetchedAt: cacheTimestamps.fetchedAt,
    expiresAt: cacheTimestamps.expiresAt,
    data: tier3.data,
  };
}
