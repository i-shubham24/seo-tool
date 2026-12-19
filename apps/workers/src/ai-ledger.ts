import { and, eq, gte, sql } from 'drizzle-orm';
import type { BudgetChecker, UsageLedgerWriter } from '@seo/ai';
import type { Database } from '@seo/db';
import { apiUsageLedger, organization } from '@seo/db/schema';

export function createDbLedgerWriter(db: Database): UsageLedgerWriter {
  return async (entry) => {
    await db.insert(apiUsageLedger).values({
      organizationId: entry.organization_id,
      projectId: entry.project_id,
      userId: entry.user_id,
      provider: entry.provider,
      endpoint: entry.endpoint,
      queueMode: entry.queue_mode,
      promptTokens: entry.prompt_tokens,
      completionTokens: entry.completion_tokens,
      estimatedCostMicroUsd: entry.estimated_cost_micro_usd,
      cacheHit: entry.cache_hit,
      metadataJson: entry.metadata_json,
    });
  };
}

/**
 * Computes remaining UTC-month budget directly from `organization` and `api_usage_ledger`
 * so trusted background workers (seo_migrator) never depend on web session context.
 */
export function createDbBudgetChecker(db: Database): BudgetChecker {
  return {
    async getRemainingMicroUsd(organizationId: string): Promise<number> {
      const now = new Date();
      const monthStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
      );

      const [orgRow] = await db
        .select({ monthlyApiBudgetCents: organization.monthlyApiBudgetCents })
        .from(organization)
        .where(eq(organization.id, organizationId));

      const budgetMicroUsd = (orgRow?.monthlyApiBudgetCents ?? 0) * 10_000;

      const [spendRow] = await db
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

      return Math.max(0, budgetMicroUsd - Number(spendRow?.spent ?? 0));
    },
  };
}
