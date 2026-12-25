import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import {
  agencyIntegrations,
  auditRuns,
  lighthousePageScans,
  bingBacklinkSnapshots,
  ga4DailyMetrics,
  geoPromptMonitors,
  geoPromptRuns,
  globalDomainCache,
  gscDailyMetrics,
  gscSiteDaily,
  projectAnnotations,
  projectCompetitors,
  projectIntegrations,
  projects,
  vGscDecliningPages,
  vGscKeywordCannibalization,
} from '@seo/db/schema';
import { domainCacheHash } from '@seo/providers';
import { AuthError, type SessionContext } from './rbac';
import { latestGa4Date, latestGscDate, rangeEnding } from './google-windows';
import { isAgencyRole } from './auth-permissions';

export interface ProjectOverviewData {
  project: {
    id: string;
    organizationId: string;
    name: string;
    domain: string;
    normalizedDomain: string;
    gscPropertyUri: string | null;
    ga4PropertyId: string | null;
    bingSiteUrl: string | null;
    googleAgencyIntegrationId?: string | null;
    bingAgencyIntegrationId?: string | null;
    targetCountry: string;
    targetLanguage: string;
  };
  kpis: {
    clicks28d: number;
    prevClicks28d: number;
    clicksPctChange: number | null;
    impressions28d: number;
    prevImpressions28d: number;
    impressionsPctChange: number | null;
    avgCtr28d: number;
    avgPosition28d: number;
    prevAvgPosition28d: number;
    ga4Sessions28d: number;
    ga4Conversions28d: number;
    clientOpenPageRank: number | null;
  };
  dailyTrend: Array<{
    date: string;
    clicks: number;
    impressions: number;
    avgPosition: number;
  }>;
  authorityComparison: Array<{
    domain: string;
    isClient: boolean;
    openPageRank: number | null;
    rank: number | null;
    history: Array<{ month: string; open_page_rank: number | null }>;
  }>;
  bingBacklinks: {
    snapshotDate: string | null;
    referringDomainsCount: number;
    totalLinksCount: number;
    topReferrers: Array<{ url: string; count: number }>;
  };
  /** Latest completed site audit (docs/16). Optional: older frozen publications lack it. */
  health?: {
    score: number | null;
    criticalCount: number;
    warningCount: number;
    pagesCrawled: number;
    completedAt: string | null;
  } | null;
  /** Average Lighthouse performance of the latest scan per device (docs/16). */
  speed?: { desktop: number | null; mobile: number | null; scannedAt: string | null } | null;
  /** Top Search Console queries over the last 28 days (docs/16). */
  topQueries?: Array<{ query: string; clicks: number; impressions: number; position: number }>;
  geoVisibility: {
    totalMonitors: number;
    totalChecks: number;
    shareOfVoicePct: number;
    latestCheckedAt: string | null;
  };
  cannibalization: Array<{
    query: string;
    competingUrlCount: number;
    totalImpressions: number;
    totalClicks: number;
    competingPages: Array<{
      page: string;
      clicks: number;
      impressions: number;
      impression_share_pct: number;
      avg_position: number;
    }>;
  }>;
  decliningPages: Array<{
    page: string;
    recentClicks: number;
    prevClicks: number;
    clickDelta: number;
    clickChangePct: number | null;
    recentImpressions: number;
    prevImpressions: number;
    recentAvgPosition: number | null;
    prevAvgPosition: number | null;
    positionDelta: number | null;
  }>;
  annotations: Array<{
    id: string;
    annotationDate: string;
    title: string;
    description: string | null;
    category: string;
    clientVisible: boolean;
  }>;
  integrations?: Array<{
    provider: string;
    status: string;
    lastSyncedAt: string | null;
    lastError: string | null;
  }>;
  sharedAgencyIntegrations?: Array<{
    id: string;
    provider: string;
    authType: string;
    accountLabel: string;
    accountEmail: string | null;
    status: string;
  }>;
}

function pctChange(curr: number, prev: number): number | null {
  if (prev === 0) return curr > 0 ? 100 : null;
  return Number((((curr - prev) / prev) * 100).toFixed(1));
}

export async function loadProjectOverview(
  ctx: SessionContext,
  projectId: string,
  /** asClient: build the client's view even when agency staff run it (used when publishing). */
  opts: { asClient?: boolean } = {}
): Promise<ProjectOverviewData> {
  const agencyView = isAgencyRole(ctx.role) && !opts.asClient;
  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      // Same windows as the Google screens (see google-windows.ts).
      const latestGsc = await latestGscDate(tx, projectId);
      const recent = rangeEnding(latestGsc, 28);
      const previous = rangeEnding(latestGsc, 28, 1);
      const recentStart = recent.start;
      const recentEnd = recent.end;
      const prevStart = previous.start;
      const prevEnd = previous.end;
      const ga4Range = rangeEnding(await latestGa4Date(tx, projectId), 28);
      const [project] = await tx
        .select({
          id: projects.id,
          organizationId: projects.organizationId,
          name: projects.name,
          domain: projects.domain,
          normalizedDomain: projects.normalizedDomain,
          gscPropertyUri: projects.gscPropertyUri,
          ga4PropertyId: projects.ga4PropertyId,
          bingSiteUrl: projects.bingSiteUrl,
          googleAgencyIntegrationId: projects.googleAgencyIntegrationId,
          bingAgencyIntegrationId: projects.bingAgencyIntegrationId,
          targetCountry: projects.targetCountry,
          targetLanguage: projects.targetLanguage,
        })
        .from(projects)
        .where(eq(projects.id, projectId));

      if (!project) {
        throw new AuthError(404, 'Project not found');
      }

      const competitors = await tx
        .select({
          normalizedDomain: projectCompetitors.normalizedDomain,
        })
        .from(projectCompetitors)
        .where(
          and(
            eq(projectCompetitors.projectId, projectId),
            eq(projectCompetitors.isActive, true)
          )
        )
        .orderBy(asc(projectCompetitors.normalizedDomain));

      // GSC 56-day daily aggregation. Prefer property totals (they include the
      // anonymised queries Google strips from the query/page breakdown).
      const siteDailyRows = await tx
        .select({
          metricDate: gscSiteDaily.metricDate,
          clicks: gscSiteDaily.clicks,
          impressions: gscSiteDaily.impressions,
          weightedPos: sql<number>`(${gscSiteDaily.avgPosition} * ${gscSiteDaily.impressions})::float8`,
        })
        .from(gscSiteDaily)
        .where(
          and(
            eq(gscSiteDaily.projectId, projectId),
            eq(gscSiteDaily.country, '*'),
            gte(gscSiteDaily.metricDate, prevStart),
            lte(gscSiteDaily.metricDate, recentEnd)
          )
        )
        .orderBy(asc(gscSiteDaily.metricDate));

      const queryDailyRows = siteDailyRows.length > 0 ? [] : await tx
        .select({
          metricDate: gscDailyMetrics.metricDate,
          clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
          impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
          weightedPos: sql<number>`COALESCE(SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}), 0)::float8`,
        })
        .from(gscDailyMetrics)
        .where(
          and(
            eq(gscDailyMetrics.projectId, projectId),
            gte(gscDailyMetrics.metricDate, prevStart),
            lte(gscDailyMetrics.metricDate, recentEnd)
          )
        )
        .groupBy(gscDailyMetrics.metricDate)
        .orderBy(asc(gscDailyMetrics.metricDate));
      const dailyRows = siteDailyRows.length > 0 ? siteDailyRows : queryDailyRows;

      let clicks28d = 0;
      let prevClicks28d = 0;
      let impressions28d = 0;
      let prevImpressions28d = 0;
      let weightedPos28d = 0;
      let prevWeightedPos28d = 0;

      const dailyTrend: ProjectOverviewData['dailyTrend'] = [];

      for (const row of dailyRows) {
        const d = String(row.metricDate);
        if (d >= recentStart && d <= recentEnd) {
          clicks28d += row.clicks;
          impressions28d += row.impressions;
          weightedPos28d += row.weightedPos;
          dailyTrend.push({
            date: d,
            clicks: row.clicks,
            impressions: row.impressions,
            avgPosition:
              row.impressions > 0
                ? Number((row.weightedPos / row.impressions).toFixed(2))
                : 0,
          });
        } else if (d >= prevStart && d <= prevEnd) {
          prevClicks28d += row.clicks;
          prevImpressions28d += row.impressions;
          prevWeightedPos28d += row.weightedPos;
        }
      }

      const avgCtr28d =
        impressions28d > 0
          ? Number(((clicks28d / impressions28d) * 100).toFixed(2))
          : 0;
      const avgPosition28d =
        impressions28d > 0
          ? Number((weightedPos28d / impressions28d).toFixed(2))
          : 0;
      const prevAvgPosition28d =
        prevImpressions28d > 0
          ? Number((prevWeightedPos28d / prevImpressions28d).toFixed(2))
          : 0;

      // GA4 28d summary
      const [ga4Agg] = await tx
        .select({
          sessions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.organicSessions}), 0)::int`,
          conversions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.conversions}), 0)::int`,
        })
        .from(ga4DailyMetrics)
        .where(
          and(
            eq(ga4DailyMetrics.projectId, projectId),
            gte(ga4DailyMetrics.metricDate, ga4Range.start),
            lte(ga4DailyMetrics.metricDate, ga4Range.end)
          )
        );

      // Latest Bing backlink snapshot
      const [latestBing] = await tx
        .select()
        .from(bingBacklinkSnapshots)
        .where(eq(bingBacklinkSnapshots.projectId, projectId))
        .orderBy(desc(bingBacklinkSnapshots.snapshotDate))
        .limit(1);

      // Off-site AI Search Visibility (GEO) Share-of-Voice (RLS allows client read-only)
      const geoMonitors = await tx
        .select({ id: geoPromptMonitors.id })
        .from(geoPromptMonitors)
        .where(eq(geoPromptMonitors.projectId, projectId));

      const geoRuns = await tx
        .select({
          brandMentioned: geoPromptRuns.brandMentioned,
          checkedAt: geoPromptRuns.checkedAt,
        })
        .from(geoPromptRuns)
        .where(eq(geoPromptRuns.projectId, projectId))
        .orderBy(desc(geoPromptRuns.checkedAt))
        .limit(80);

      const geoTotalChecks = geoRuns.length;
      const geoMentionCount = geoRuns.filter((r) => r.brandMentioned).length;
      const geoSovPct =
        geoTotalChecks > 0 ? Math.round((geoMentionCount / geoTotalChecks) * 100) : 0;

      // OpenPageRank from Zone B global_domain_cache (readable across orgs)
      const allDomains = [
        project.normalizedDomain,
        ...competitors.map((c) => c.normalizedDomain),
      ];
      const domainHashes = allDomains.map((d) => domainCacheHash(d, 'US'));
      const cachedDomains =
        domainHashes.length > 0
          ? await tx
              .select()
              .from(globalDomainCache)
              .where(inArray(globalDomainCache.domainHash, domainHashes))
          : [];

      const cachedByDomain = new Map(
        cachedDomains.map((c) => [c.normalizedDomain, c])
      );

      const authorityComparison = allDomains.map((domain, idx) => {
        const match = cachedByDomain.get(domain);
        return {
          domain,
          isClient: idx === 0,
          openPageRank:
            match?.openPageRank !== null && match?.openPageRank !== undefined
              ? Number(match.openPageRank)
              : null,
          rank: match?.oprRankInteger ?? null,
          history: Array.isArray(match?.oprHistoryJson)
            ? (match.oprHistoryJson as Array<{
                month: string;
                open_page_rank: number | null;
              }>)
            : [],
        };
      });

      // Zero-cost SQL intelligence views (security_invoker = true)
      const cannibRows = await tx
        .select()
        .from(vGscKeywordCannibalization)
        .where(eq(vGscKeywordCannibalization.projectId, projectId))
        .orderBy(desc(vGscKeywordCannibalization.totalImpressions))
        .limit(25);

      const declineRows = await tx
        .select()
        .from(vGscDecliningPages)
        .where(eq(vGscDecliningPages.projectId, projectId))
        .orderBy(asc(vGscDecliningPages.clickDelta))
        .limit(25);

      const annotationRows = await tx
        .select({
          id: projectAnnotations.id,
          annotationDate: projectAnnotations.annotationDate,
          title: projectAnnotations.title,
          description: projectAnnotations.description,
          category: projectAnnotations.category,
          clientVisible: projectAnnotations.clientVisible,
        })
        .from(projectAnnotations)
        // Internal notes stay agency-only even when agency staff build the client view (spec 14).
        .where(
          and(eq(projectAnnotations.projectId, projectId), agencyView ? undefined : eq(projectAnnotations.clientVisible, true))
        )
        .orderBy(desc(projectAnnotations.annotationDate), desc(projectAnnotations.createdAt))
        .limit(40);

      let integrations: ProjectOverviewData['integrations'];
      let sharedAgencyIntegrations: ProjectOverviewData['sharedAgencyIntegrations'];
      if (agencyView) {
        const intRows = await tx
          .select({
            provider: projectIntegrations.provider,
            status: projectIntegrations.status,
            lastSyncedAt: projectIntegrations.lastSyncedAt,
            lastError: projectIntegrations.lastError,
          })
          .from(projectIntegrations)
          .where(eq(projectIntegrations.projectId, projectId));

        integrations = intRows.map((r) => ({
          provider: r.provider,
          status: r.status,
          lastSyncedAt: r.lastSyncedAt ? r.lastSyncedAt.toISOString() : null,
          lastError: r.lastError,
        }));

        const sharedRows = await tx
          .select({
            id: agencyIntegrations.id,
            provider: agencyIntegrations.provider,
            authType: agencyIntegrations.authType,
            accountLabel: agencyIntegrations.accountLabel,
            accountEmail: agencyIntegrations.accountEmail,
            status: agencyIntegrations.status,
          })
          .from(agencyIntegrations)
          .orderBy(desc(agencyIntegrations.createdAt));

        sharedAgencyIntegrations = sharedRows;
      }

      const [latestAudit] = await tx
        .select({
          healthScore: auditRuns.healthScore,
          criticalCount: auditRuns.criticalCount,
          warningCount: auditRuns.warningCount,
          pagesCrawled: auditRuns.pagesCrawled,
          completedAt: auditRuns.completedAt,
        })
        .from(auditRuns)
        .where(and(eq(auditRuns.projectId, project.id), eq(auditRuns.status, 'completed')))
        .orderBy(desc(auditRuns.completedAt))
        .limit(1);

      const scanRows = await tx
        .select({
          batchId: lighthousePageScans.batchId,
          formFactor: lighthousePageScans.formFactor,
          performance: lighthousePageScans.performance,
          scannedAt: lighthousePageScans.scannedAt,
        })
        .from(lighthousePageScans)
        .where(and(eq(lighthousePageScans.projectId, project.id), eq(lighthousePageScans.status, 'ok')))
        .orderBy(desc(lighthousePageScans.scannedAt))
        .limit(120);
      const speedFor = (ff: string) => {
        const first = scanRows.find((r) => r.formFactor === ff);
        if (!first) return null;
        const vals = scanRows
          .filter((r) => r.batchId === first.batchId && r.formFactor === ff && r.performance !== null)
          .map((r) => Number(r.performance));
        return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
      };
      const speed = scanRows.length
        ? { desktop: speedFor('desktop'), mobile: speedFor('mobile'), scannedAt: scanRows[0]!.scannedAt.toISOString() }
        : null;

      const topQueryRows = await tx
        .select({
          query: gscDailyMetrics.query,
          clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
          impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
          weightedPos: sql<number>`COALESCE(SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}), 0)::float8`,
        })
        .from(gscDailyMetrics)
        .where(
          and(
            eq(gscDailyMetrics.projectId, project.id),
            gte(gscDailyMetrics.metricDate, recentStart),
            lte(gscDailyMetrics.metricDate, recentEnd)
          )
        )
        .groupBy(gscDailyMetrics.query)
        .orderBy(desc(sql`SUM(${gscDailyMetrics.clicks})`), desc(sql`SUM(${gscDailyMetrics.impressions})`))
        .limit(5);
      const topQueries = topQueryRows.map((r) => ({
        query: r.query,
        clicks: Number(r.clicks),
        impressions: Number(r.impressions),
        position: r.impressions > 0 ? Number((Number(r.weightedPos) / Number(r.impressions)).toFixed(1)) : 0,
      }));

      const safeProject = agencyView
        ? project
        : {
            id: project.id,
            organizationId: project.organizationId,
            name: project.name,
            domain: project.domain,
            normalizedDomain: project.normalizedDomain,
            gscPropertyUri: project.gscPropertyUri,
            ga4PropertyId: project.ga4PropertyId,
            bingSiteUrl: project.bingSiteUrl,
            targetCountry: project.targetCountry,
            targetLanguage: project.targetLanguage,
          };

      return {
        project: safeProject,
        kpis: {
          clicks28d,
          prevClicks28d,
          clicksPctChange: pctChange(clicks28d, prevClicks28d),
          impressions28d,
          prevImpressions28d,
          impressionsPctChange: pctChange(impressions28d, prevImpressions28d),
          avgCtr28d,
          avgPosition28d,
          prevAvgPosition28d,
          ga4Sessions28d: ga4Agg?.sessions ?? 0,
          ga4Conversions28d: ga4Agg?.conversions ?? 0,
          clientOpenPageRank: authorityComparison[0]?.openPageRank ?? null,
        },
        dailyTrend,
        authorityComparison,
        speed,
        topQueries,
        health: latestAudit
          ? {
              score: latestAudit.healthScore === null ? null : Number(latestAudit.healthScore),
              criticalCount: latestAudit.criticalCount ?? 0,
              warningCount: latestAudit.warningCount ?? 0,
              pagesCrawled: latestAudit.pagesCrawled ?? 0,
              completedAt: latestAudit.completedAt ? latestAudit.completedAt.toISOString() : null,
            }
          : null,
        bingBacklinks: {
          snapshotDate: latestBing?.snapshotDate
            ? String(latestBing.snapshotDate)
            : null,
          referringDomainsCount: latestBing?.referringDomainsCount ?? 0,
          totalLinksCount: latestBing?.totalLinksCount ?? 0,
          topReferrers: Array.isArray(latestBing?.topReferrersJson)
            ? (latestBing.topReferrersJson as Array<{
                url: string;
                count: number;
              }>)
            : [],
        },
        geoVisibility: {
          totalMonitors: geoMonitors.length,
          totalChecks: geoTotalChecks,
          shareOfVoicePct: geoSovPct,
          latestCheckedAt: geoRuns[0]?.checkedAt
            ? geoRuns[0].checkedAt.toISOString()
            : null,
        },
        cannibalization: cannibRows.map((r) => ({
          query: r.query,
          competingUrlCount: r.competingUrlCount,
          totalImpressions: r.totalImpressions,
          totalClicks: r.totalClicks,
          competingPages: Array.isArray(r.competingPagesJson)
            ? (r.competingPagesJson as ProjectOverviewData['cannibalization'][number]['competingPages'])
            : [],
        })),
        decliningPages: declineRows.map((r) => ({
          page: r.page,
          recentClicks: r.recentClicks,
          prevClicks: r.prevClicks,
          clickDelta: r.clickDelta,
          clickChangePct: r.clickChangePct ? Number(r.clickChangePct) : null,
          recentImpressions: r.recentImpressions,
          prevImpressions: r.prevImpressions,
          recentAvgPosition: r.recentAvgPosition
            ? Number(r.recentAvgPosition)
            : null,
          prevAvgPosition: r.prevAvgPosition ? Number(r.prevAvgPosition) : null,
          positionDelta: r.positionDelta ? Number(r.positionDelta) : null,
        })),
        annotations: annotationRows.map((a) => ({
          id: a.id,
          annotationDate: String(a.annotationDate),
          title: a.title,
          description: a.description,
          category: a.category,
          clientVisible: a.clientVisible,
        })),
        ...(integrations ? { integrations } : {}),
        ...(sharedAgencyIntegrations ? { sharedAgencyIntegrations } : {}),
      };
    }
  );
}
