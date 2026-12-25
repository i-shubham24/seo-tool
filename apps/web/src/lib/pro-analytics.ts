import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import {
  gscSiteDaily,
  cannibalizationResolutions,
  ga4DailyMetrics,
  gscDailyMetrics,
  projects,
  serpFeatureSnapshots,
  vGscAnomalies,
  vGscKeywordCannibalization,
} from '@seo/db/schema';
import { AuthError, type SessionContext } from './rbac';
import { latestGa4Date, latestGscDate, rangeEnding } from './google-windows';
import { loadTaskRoiAttribution, type TaskRoiSummary } from './task-roi';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export interface ProAnalyticsData {
  revenue: {
    avgConversionValueCents: number;
    currency: string;
    conversions28d: number;
    clicks28d: number;
    estimatedPipelineValue: number;
    topPagesByValue: Array<{
      page: string;
      clicks: number;
      impressions: number;
      estimatedValue: number;
    }>;
  };
  anomalies: {
    baselineAvgClicks: number;
    recentAvgClicks: number;
    clicksZScore: number;
    baselineAvgImpressions: number;
    recentAvgImpressions: number;
    impressionsZScore: number;
    status: 'spike' | 'drop' | 'normal' | 'insufficient_data';
  };
  serpFeatures: Array<{
    id: string;
    query: string;
    country: string;
    hasFeaturedSnippet: boolean;
    hasPaa: boolean;
    hasLocalPack: boolean;
    hasAiOverview: boolean;
    hasSitelinks: boolean;
    clientHasSitelinks: boolean;
    clientCitedInAiOverview: boolean;
    clientOwnsSnippet: boolean;
    competitorOwnerDomain: string | null;
    paaQuestions: string[];
    capturedAt: string;
  }>;
  cannibalizationCohorts: Array<{
    id: string;
    query: string;
    primaryUrl: string;
    baselineClicks28d: number;
    baselineCompetingUrls: number;
    currentClicks28d: number;
    currentCompetingUrls: number;
    status: string;
    resolvedAt: string;
  }>;
  taskRoi?: TaskRoiSummary;
}

export async function loadProAnalytics(
  ctx: SessionContext,
  projectId: string
): Promise<ProAnalyticsData> {
  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      // Same 28-day windows as Search Console and GA4 show.
      const start28 = rangeEnding(await latestGscDate(tx, projectId), 28).start;
      const ga4Start28 = rangeEnding(await latestGa4Date(tx, projectId), 28).start;
      const [project] = await tx
        .select({
          id: projects.id,
          avgConversionValueCents: projects.avgConversionValueCents,
          currency: projects.currency,
        })
        .from(projects)
        .where(eq(projects.id, projectId));
      if (!project) {
        throw new AuthError(404, 'Project not found');
      }

      const [ga4Agg] = await tx
        .select({
          conversions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.conversions}), 0)::int`,
        })
        .from(ga4DailyMetrics)
        .where(
          and(
            eq(ga4DailyMetrics.projectId, projectId),
            gte(ga4DailyMetrics.metricDate, ga4Start28)
          )
        );

      const [gscAgg] = await tx
        .select({
          clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
        })
        .from(gscDailyMetrics)
        .where(
          and(
            eq(gscDailyMetrics.projectId, projectId),
            gte(gscDailyMetrics.metricDate, start28)
          )
        );

      const topPagesRaw = await tx
        .select({
          page: gscDailyMetrics.page,
          clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
          impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
        })
        .from(gscDailyMetrics)
        .where(
          and(
            eq(gscDailyMetrics.projectId, projectId),
            gte(gscDailyMetrics.metricDate, start28)
          )
        )
        .groupBy(gscDailyMetrics.page)
        .orderBy(desc(sql`SUM(${gscDailyMetrics.clicks})`), desc(sql`SUM(${gscDailyMetrics.impressions})`))
        .limit(8);

      const convVal = (project.avgConversionValueCents ?? 0) / 100;
      const conversions28d = ga4Agg?.conversions ?? 0;
      const [siteAgg] = await tx
        .select({
          rows: sql<number>`COUNT(*)::int`,
          clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
        })
        .from(gscSiteDaily)
        .where(
          and(
            eq(gscSiteDaily.projectId, projectId),
            eq(gscSiteDaily.country, '*'),
            gte(gscSiteDaily.metricDate, start28)
          )
        );
      // Property totals include anonymised queries; fall back to the query-level sum.
      const clicks28d = siteAgg && siteAgg.rows > 0 ? siteAgg.clicks : gscAgg?.clicks ?? 0;
      // Use direct GA4 conversions when tracked; otherwise conservative 2.5% click-to-lead model
      const estimatedPipelineValue =
        conversions28d > 0
          ? Number((conversions28d * convVal).toFixed(2))
          : Number((clicks28d * 0.025 * convVal).toFixed(2));

      const topPagesByValue = topPagesRaw.map((p) => ({
        page: p.page,
        clicks: p.clicks,
        impressions: p.impressions,
        estimatedValue: Number((p.clicks * 0.025 * convVal).toFixed(2)),
      }));

      const [anom] = await tx
        .select()
        .from(vGscAnomalies)
        .where(eq(vGscAnomalies.projectId, projectId))
        .limit(1);

      const clicksZ = anom ? Number(anom.clicksZScore) : 0;
      const imprZ = anom ? Number(anom.impressionsZScore) : 0;
      let anomalyStatus: ProAnalyticsData['anomalies']['status'] = 'insufficient_data';
      if (anom && anom.baselineDays >= 7 && anom.recentDays >= 3) {
        if (clicksZ <= -1.5 || imprZ <= -1.5) anomalyStatus = 'drop';
        else if (clicksZ >= 1.5 || imprZ >= 1.5) anomalyStatus = 'spike';
        else anomalyStatus = 'normal';
      }

      const featureRows = await tx
        .select()
        .from(serpFeatureSnapshots)
        .where(eq(serpFeatureSnapshots.projectId, projectId))
        .orderBy(desc(serpFeatureSnapshots.capturedAt))
        .limit(20);

      const cohorts = await tx
        .select()
        .from(cannibalizationResolutions)
        .where(eq(cannibalizationResolutions.projectId, projectId))
        .orderBy(desc(cannibalizationResolutions.resolvedAt))
        .limit(12);

      const currentCannib = await tx
        .select()
        .from(vGscKeywordCannibalization)
        .where(eq(vGscKeywordCannibalization.projectId, projectId));
      const cannibMap = new Map(currentCannib.map((c) => [c.query, c]));

      const gscEnd = rangeEnding(await latestGscDate(tx, projectId), 28).end;
      const taskRoi = await loadTaskRoiAttribution(tx, {
        projectId,
        latestGscDateIso: gscEnd,
        avgConversionValueCents: project.avgConversionValueCents,
        clientOnly: ctx.role.startsWith('client_'),
      }).catch(() => ({
        totalCompletedTracked: 0,
        netClicksGain14d: 0,
        netImpressionsGain14d: 0,
        estimatedValueLiftMonthly: 0,
        items: [],
      }));

      return {
        revenue: {
          avgConversionValueCents: project.avgConversionValueCents,
          currency: project.currency,
          conversions28d,
          clicks28d,
          estimatedPipelineValue,
          topPagesByValue,
        },
        anomalies: {
          baselineAvgClicks: anom ? Number(anom.baselineAvgClicks) : 0,
          recentAvgClicks: anom ? Number(anom.recentAvgClicks) : 0,
          clicksZScore: clicksZ,
          baselineAvgImpressions: anom ? Number(anom.baselineAvgImpressions) : 0,
          recentAvgImpressions: anom ? Number(anom.recentAvgImpressions) : 0,
          impressionsZScore: imprZ,
          status: anomalyStatus,
        },
        serpFeatures: featureRows.map((r) => ({
          id: r.id,
          query: r.query,
          country: r.country,
          hasFeaturedSnippet: r.hasFeaturedSnippet,
          hasPaa: r.hasPaa,
          hasLocalPack: r.hasLocalPack,
          hasAiOverview: r.hasAiOverview,
          hasSitelinks: r.hasSitelinks,
          clientHasSitelinks: r.clientHasSitelinks,
          clientCitedInAiOverview: r.clientCitedInAiOverview,
          clientOwnsSnippet: r.clientOwnsSnippet,
          competitorOwnerDomain: r.competitorOwnerDomain,
          paaQuestions: Array.isArray(r.paaQuestionsJson)
            ? (r.paaQuestionsJson as string[])
            : [],
          capturedAt: r.capturedAt.toISOString(),
        })),
        cannibalizationCohorts: cohorts.map((c) => {
          const live = cannibMap.get(c.query);
          return {
            id: c.id,
            query: c.query,
            primaryUrl: c.primaryUrl,
            baselineClicks28d: c.baselineClicks28d,
            baselineCompetingUrls: c.baselineCompetingUrls,
            currentClicks28d: live?.totalClicks ?? c.baselineClicks28d,
            currentCompetingUrls: live?.competingUrlCount ?? 1,
            status: !live ? 'resolved' : c.status,
            resolvedAt: c.resolvedAt.toISOString(),
          };
        }),
        taskRoi,
      };
    }
  );
}
