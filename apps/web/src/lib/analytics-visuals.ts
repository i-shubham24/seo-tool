import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { gscDailyMetrics, projects } from '@seo/db/schema';
import type { SessionContext } from './rbac';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function loadDbAnalyticsVisuals(ctx: SessionContext, projectId: string) {
  const startDate = isoDaysAgo(30);

  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const [project] = await tx
        .select({
          id: projects.id,
          normalizedDomain: projects.normalizedDomain,
          targetCountry: projects.targetCountry,
          gscPropertyUri: projects.gscPropertyUri,
          ga4PropertyId: projects.ga4PropertyId,
        })
        .from(projects)
        .where(eq(projects.id, projectId));
      if (!project) return null;

      const topQueries = await tx
        .select({
          query: gscDailyMetrics.query,
          clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
          impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
          avgPosition: sql<number>`COALESCE(ROUND(AVG(${gscDailyMetrics.avgPosition})::numeric, 1), 0)::float`,
        })
        .from(gscDailyMetrics)
        .where(
          and(
            eq(gscDailyMetrics.projectId, projectId),
            gte(gscDailyMetrics.metricDate, startDate)
          )
        )
        .groupBy(gscDailyMetrics.query)
        .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`))
        .limit(8);

      const topPages = await tx
        .select({
          page: gscDailyMetrics.page,
          clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
          impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
          avgPosition: sql<number>`COALESCE(ROUND(AVG(${gscDailyMetrics.avgPosition})::numeric, 1), 0)::float`,
        })
        .from(gscDailyMetrics)
        .where(
          and(
            eq(gscDailyMetrics.projectId, projectId),
            gte(gscDailyMetrics.metricDate, startDate)
          )
        )
        .groupBy(gscDailyMetrics.page)
        .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`))
        .limit(8);

      return { project, topQueries, topPages, startDate };
    }
  );
}
