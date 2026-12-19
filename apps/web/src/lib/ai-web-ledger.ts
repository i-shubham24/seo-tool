import type { BudgetChecker, UsageLedgerWriter } from '@seo/ai';
import { getAdminDb } from '@seo/db';
import { apiUsageLedger, organization } from '@seo/db/schema';
import { and, eq, gte, sql } from 'drizzle-orm';

/**
 * Checks remaining org monthly API budget directly without `security_invoker` view traps.
 * Reads `organization.monthlyApiBudgetCents` and sums UTC-month spend in `api_usage_ledger`.
 */
export function createWebAiBudgetChecker(): BudgetChecker {
  return {
    async getRemainingMicroUsd(organizationId: string): Promise<number> {
      const db = getAdminDb();
      const [orgRow] = await db
        .select({ monthlyApiBudgetCents: organization.monthlyApiBudgetCents })
        .from(organization)
        .where(eq(organization.id, organizationId));

      if (!orgRow) return 0;

      const now = new Date();
      const monthStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
      );

      const [spendRow] = await db
        .select({
          spentMicroUsd: sql<number>`COALESCE(SUM(${apiUsageLedger.estimatedCostMicroUsd}), 0)::bigint`,
        })
        .from(apiUsageLedger)
        .where(
          and(
            eq(apiUsageLedger.organizationId, organizationId),
            gte(apiUsageLedger.createdAt, monthStart)
          )
        );

      const budgetMicroUsd = Number(orgRow.monthlyApiBudgetCents) * 10_000;
      const spentMicroUsd = Number(spendRow?.spentMicroUsd ?? 0);
      return Math.max(0, budgetMicroUsd - spentMicroUsd);
    },
  };
}

/**
 * Appends an immutable LLM usage record to `api_usage_ledger`.
 */
export function createWebAiLedgerWriter(): UsageLedgerWriter {
  return async (entry) => {
    const db = getAdminDb();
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
