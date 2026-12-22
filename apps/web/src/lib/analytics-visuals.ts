import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { gscDailyMetrics, gscDimensionDaily, gscSiteDaily, projects } from '@seo/db/schema';
import type { SessionContext } from './rbac';
import { latestGa4Date, latestGscDate, rangeEnding } from './google-windows';

/**
 * Stored Search Console tables for the overview, using the same "Last 28 days"
 * window as Search Console (ending on the latest day with data).
 */
export async function loadDbAnalyticsVisuals(ctx: SessionContext, projectId: string) {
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

      const gscRange = rangeEnding(await latestGscDate(tx, projectId), 28);
      const ga4Range = rangeEnding(await latestGa4Date(tx, projectId), 28);
      const startDate = gscRange.start;

      // Queries and pages exactly as the Search Console tables report them.
      // Position is impression-weighted, which is how Google averages it.
      async function topByDimension(dimension: 'query' | 'page') {
        return tx
          .select({
            key: gscDimensionDaily.dimensionValue,
            clicks: sql<number>`COALESCE(SUM(${gscDimensionDaily.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscDimensionDaily.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscDimensionDaily.avgPosition} * ${gscDimensionDaily.impressions}) / NULLIF(SUM(${gscDimensionDaily.impressions}), 0))::numeric, 1), 0)::float`,
          })
          .from(gscDimensionDaily)
          .where(
            and(
              eq(gscDimensionDaily.projectId, projectId),
              eq(gscDimensionDaily.dimension, dimension),
              gte(gscDimensionDaily.metricDate, gscRange.start),
              lte(gscDimensionDaily.metricDate, gscRange.end)
            )
          )
          .groupBy(gscDimensionDaily.dimensionValue)
          .orderBy(desc(sql`SUM(${gscDimensionDaily.impressions})`), desc(sql`SUM(${gscDimensionDaily.clicks})`))
          .limit(8);
      }

      // Fallback for projects synced before per-dimension totals existed.
      async function legacyTop(column: typeof gscDailyMetrics.query | typeof gscDailyMetrics.page) {
        return tx
          .select({
            key: column,
            clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}) / NULLIF(SUM(${gscDailyMetrics.impressions}), 0))::numeric, 1), 0)::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, gscRange.start),
              lte(gscDailyMetrics.metricDate, gscRange.end)
            )
          )
          .groupBy(column)
          .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`))
          .limit(8);
      }

      let queryRows = await topByDimension('query');
      let pageRows = await topByDimension('page');
      if (queryRows.length === 0) queryRows = await legacyTop(gscDailyMetrics.query);
      if (pageRows.length === 0) pageRows = await legacyTop(gscDailyMetrics.page);

      const topQueries = queryRows.map((r) => ({ query: r.key, clicks: r.clicks, impressions: r.impressions, avgPosition: r.avgPosition }));
      const topPages = pageRows.map((r) => ({ page: r.key, clicks: r.clicks, impressions: r.impressions, avgPosition: r.avgPosition }));

      // Stored Search Console country totals (include anonymised queries).
      const countries = await tx
        .select({
          code: gscSiteDaily.country,
          clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
          impressions: sql<number>`COALESCE(SUM(${gscSiteDaily.impressions}), 0)::int`,
        })
        .from(gscSiteDaily)
        .where(
          and(
            eq(gscSiteDaily.projectId, projectId),
            sql`${gscSiteDaily.country} <> '*'`,
            gte(gscSiteDaily.metricDate, gscRange.start),
            lte(gscSiteDaily.metricDate, gscRange.end)
          )
        )
        .groupBy(gscSiteDaily.country)
        .orderBy(desc(sql`SUM(${gscSiteDaily.impressions})`))
        .limit(25);

      return { project, topQueries, topPages, countries, startDate, gscRange, ga4Range };
    }
  );
}
