import { NextResponse } from 'next/server';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import {
  gscDailyMetrics,
  projects,
  vGscDecliningPages,
  vGscKeywordCannibalization,
} from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Zero-cost proactive SEO Radar (Semrush/Ahrefs/Ubersuggest-style actionable opportunities)
 * computed purely from synced PostgreSQL GSC history & intelligence views.
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const d7 = isoDaysAgo(7);
    const d14 = isoDaysAgo(14);
    const d28 = isoDaysAgo(28);

    const data = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, normalizedDomain: projects.normalizedDomain })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        // 1. Striking-distance queries (avg position 4..25 over trailing 28d, ordered by impressions)
        const queryRows28d = await tx
          .select({
            query: gscDailyMetrics.query,
            page: gscDailyMetrics.page,
            clicks: sql<number>`SUM(${gscDailyMetrics.clicks})::int`,
            impressions: sql<number>`SUM(${gscDailyMetrics.impressions})::int`,
            avgPosition: sql<number>`ROUND(AVG(${gscDailyMetrics.avgPosition})::numeric, 1)::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, d28)
            )
          )
          .groupBy(gscDailyMetrics.query, gscDailyMetrics.page)
          .orderBy(sql`SUM(${gscDailyMetrics.impressions}) DESC`)
          .limit(200);

        const strikingDistance = queryRows28d
          .filter((r) => r.avgPosition >= 4 && r.avgPosition <= 25 && r.impressions >= 10)
          .map((r) => ({
            ...r,
            ctrPct:
              r.impressions > 0
                ? Number(((r.clicks / r.impressions) * 100).toFixed(2))
                : 0,
            opportunityType: 'striking_distance' as const,
            suggestedAction: `Strengthen H2 sections, internal links, and FAQ on ${r.page} targeting "${r.query}" to push into Top 3.`,
          }))
          .slice(0, 15);

        const lowCtrOpportunities = queryRows28d
          .filter((r) => {
            const ctr = r.impressions > 0 ? (r.clicks / r.impressions) * 100 : 0;
            return r.impressions >= 25 && r.avgPosition <= 30 && ctr < 1.5;
          })
          .map((r) => ({
            ...r,
            ctrPct:
              r.impressions > 0
                ? Number(((r.clicks / r.impressions) * 100).toFixed(2))
                : 0,
            opportunityType: 'low_ctr' as const,
            suggestedAction: `Rewrite <title> and meta description for "${r.query}" to highlight AU stock/dispatch, fitment, and pricing.`,
          }))
          .slice(0, 15);

        // 2. Trailing 7d vs previous 7d rank movers (drops & wins)
        const curr7Rows = await tx
          .select({
            query: gscDailyMetrics.query,
            clicks: sql<number>`SUM(${gscDailyMetrics.clicks})::int`,
            impressions: sql<number>`SUM(${gscDailyMetrics.impressions})::int`,
            avgPosition: sql<number>`AVG(${gscDailyMetrics.avgPosition})::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, d7)
            )
          )
          .groupBy(gscDailyMetrics.query);

        const prev7Rows = await tx
          .select({
            query: gscDailyMetrics.query,
            clicks: sql<number>`SUM(${gscDailyMetrics.clicks})::int`,
            impressions: sql<number>`SUM(${gscDailyMetrics.impressions})::int`,
            avgPosition: sql<number>`AVG(${gscDailyMetrics.avgPosition})::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, d14),
              lt(gscDailyMetrics.metricDate, d7)
            )
          )
          .groupBy(gscDailyMetrics.query);

        const prevMap = new Map(prev7Rows.map((r) => [r.query, r]));
        const movers = curr7Rows
          .map((curr) => {
            const prev = prevMap.get(curr.query);
            if (!prev || (curr.impressions < 5 && prev.impressions < 5)) return null;
            const posDelta = Number((prev.avgPosition - curr.avgPosition).toFixed(1)); // positive = improved
            return {
              query: curr.query,
              currPosition: Number(curr.avgPosition.toFixed(1)),
              prevPosition: Number(prev.avgPosition.toFixed(1)),
              positionChange: posDelta,
              currClicks: curr.clicks,
              prevClicks: prev.clicks,
              currImpressions: curr.impressions,
              prevImpressions: prev.impressions,
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null && Math.abs(x.positionChange) >= 2);

        const rankDrops = [...movers]
          .filter((m) => m.positionChange < 0)
          .sort((a, b) => a.positionChange - b.positionChange)
          .slice(0, 10);

        const rankWins = [...movers]
          .filter((m) => m.positionChange > 0)
          .sort((a, b) => b.positionChange - a.positionChange)
          .slice(0, 10);

        // 3. Existing SQL intelligence views (cannibalization + decay)
        const cannibalization = await tx
          .select()
          .from(vGscKeywordCannibalization)
          .where(eq(vGscKeywordCannibalization.projectId, projectId))
          .orderBy(desc(vGscKeywordCannibalization.totalImpressions))
          .limit(15);

        const decliningPages = await tx
          .select()
          .from(vGscDecliningPages)
          .where(eq(vGscDecliningPages.projectId, projectId))
          .limit(15);

        return {
          strikingDistance,
          lowCtrOpportunities,
          rankDrops,
          rankWins,
          cannibalization,
          decliningPages,
        };
      }
    );

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
