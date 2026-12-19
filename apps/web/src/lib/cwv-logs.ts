import { desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { botLogAnalyses, bulkCwvSnapshots } from '@seo/db/schema';
import type { SessionContext } from '@/lib/rbac';
import type {
  BotLogAnalysisItem,
  BulkCwvSnapshotItem,
} from '@/components/projects/CwvAndBotLogsPanel';

export async function loadCwvAndBotLogs(
  ctx: SessionContext,
  projectId: string
): Promise<{
  cwvSnapshots: BulkCwvSnapshotItem[];
  logAnalyses: BotLogAnalysisItem[];
}> {
  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const cwvRows = await tx
        .select()
        .from(bulkCwvSnapshots)
        .where(eq(bulkCwvSnapshots.projectId, projectId))
        .orderBy(desc(bulkCwvSnapshots.checkedAt))
        .limit(20);

      const logRows = await tx
        .select()
        .from(botLogAnalyses)
        .where(eq(botLogAnalyses.projectId, projectId))
        .orderBy(desc(botLogAnalyses.analyzedAt))
        .limit(10);

      return {
        cwvSnapshots: cwvRows.map((r) => ({
          id: r.id,
          url: r.url,
          templateGroup: r.templateGroup,
          strategy: r.strategy,
          performanceScore: r.performanceScore,
          lcpMs: r.lcpMs,
          inpMs: r.inpMs,
          cls: r.cls,
          ttfbMs: r.ttfbMs,
          checkedAt: r.checkedAt.toISOString(),
        })),
        logAnalyses: logRows.map((l) => ({
          id: l.id,
          logFormat: l.logFormat,
          totalLines: l.totalLines,
          botRequestsCount: l.botRequestsCount,
          searchBotHitsJson:
            (l.searchBotHitsJson as Record<string, number>) ?? {},
          aiBotHitsJson: (l.aiBotHitsJson as Record<string, number>) ?? {},
          statusBreakdownJson:
            (l.statusBreakdownJson as Record<string, number>) ?? {},
          wastedCrawlPct: Number(l.wastedCrawlPct ?? 0),
          topWastedPathsJson: Array.isArray(l.topWastedPathsJson)
            ? (l.topWastedPathsJson as Array<{
                path: string;
                status: number;
                hits: number;
              }>)
            : [],
          analyzedAt: l.analyzedAt.toISOString(),
        })),
      };
    }
  );
}
