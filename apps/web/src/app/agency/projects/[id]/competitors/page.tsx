import { notFound } from 'next/navigation';
import { and, asc, desc, eq, gt, gte, sql } from 'drizzle-orm';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  globalCompetitorGapCache,
  gscDailyMetrics,
  keywordClusters,
  localGridScans,
  projectCompetitors,
  projects,
  vOrgMonthlyApiSpend,
} from '@seo/db/schema';
import {
  PAID_COST_ESTIMATES_MICRO_USD,
  competitorGapHash,
} from '@seo/providers';
import { AuthError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { CompetitorLabClient } from '@/components/competitors/CompetitorLabClient';
import { maxActiveCompetitors } from '@/lib/limits';
import { loadRankTracking } from '@/lib/rank-tracking';
import type { LocalGridScanView } from '@/components/competitors/LocalGridPanel';

export const dynamic = 'force-dynamic';

export default async function AgencyCompetitorLabPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireAgencyRole();

  let state;
  try {
    state = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            name: projects.name,
            domain: projects.domain,
            normalizedDomain: projects.normalizedDomain,
            targetCountry: projects.targetCountry,
            targetLanguage: projects.targetLanguage,
          })
          .from(projects)
          .where(eq(projects.id, parsed.data));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const competitors = await tx
          .select({
            id: projectCompetitors.id,
            competitorDomain: projectCompetitors.competitorDomain,
            normalizedDomain: projectCompetitors.normalizedDomain,
          })
          .from(projectCompetitors)
          .where(
            and(
              eq(projectCompetitors.projectId, parsed.data),
              eq(projectCompetitors.isActive, true)
            )
          )
          .orderBy(asc(projectCompetitors.normalizedDomain));

        const [spend] = await tx
          .select()
          .from(vOrgMonthlyApiSpend)
          .where(eq(vOrgMonthlyApiSpend.organizationId, ctx.orgId));

        const clusters = await tx
          .select()
          .from(keywordClusters)
          .where(eq(keywordClusters.projectId, parsed.data))
          .orderBy(desc(keywordClusters.createdAt))
          .limit(20);

        const cutoff = new Date();
        cutoff.setUTCDate(cutoff.getUTCDate() - 30);
        const cutoffStr = cutoff.toISOString().slice(0, 10);

        const gscTopQueries = await tx
          .select({
            query: gscDailyMetrics.query,
            clicks: sql<number>`SUM(${gscDailyMetrics.clicks})::int`,
            impressions: sql<number>`SUM(${gscDailyMetrics.impressions})::int`,
            avgPosition: sql<number>`ROUND(AVG(${gscDailyMetrics.avgPosition})::numeric, 1)::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, parsed.data),
              gte(gscDailyMetrics.metricDate, cutoffStr)
            )
          )
          .groupBy(gscDailyMetrics.query)
          .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`))
          .limit(20);

        return { project, competitors, spend, clusters, gscTopQueries };
      }
    );
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  const adminDb = getAdminDb();
  const cachedStatuses: Record<
    string,
    { keywordGapCached: boolean; backlinkGapCached: boolean }
  > = {};

  for (const comp of state.competitors) {
    const kwHash = competitorGapHash(
      'keyword_intersection',
      state.project.normalizedDomain,
      comp.normalizedDomain,
      state.project.targetCountry,
      state.project.targetLanguage,
      100
    );
    const blHash = competitorGapHash(
      'backlink_intersection',
      state.project.normalizedDomain,
      comp.normalizedDomain,
      state.project.targetCountry,
      state.project.targetLanguage,
      100
    );

    const [kwHit] = await adminDb
      .select({ gapHash: globalCompetitorGapCache.gapHash })
      .from(globalCompetitorGapCache)
      .where(
        and(
          eq(globalCompetitorGapCache.gapHash, kwHash),
          gt(globalCompetitorGapCache.expiresAt, new Date())
        )
      );
    const [blHit] = await adminDb
      .select({ gapHash: globalCompetitorGapCache.gapHash })
      .from(globalCompetitorGapCache)
      .where(
        and(
          eq(globalCompetitorGapCache.gapHash, blHash),
          gt(globalCompetitorGapCache.expiresAt, new Date())
        )
      );

    cachedStatuses[comp.normalizedDomain] = {
      keywordGapCached: Boolean(kwHit),
      backlinkGapCached: Boolean(blHit),
    };
  }

  const rankTracking = await loadRankTracking(ctx, parsed.data);
  const gridScans = await withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    (tx) =>
      tx
        .select()
        .from(localGridScans)
        .where(eq(localGridScans.projectId, parsed.data))
        .orderBy(desc(localGridScans.createdAt))
        .limit(20)
  );

  return (
    <CompetitorLabClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      project={state.project}
      competitors={state.competitors}
      maxCompetitors={maxActiveCompetitors()}
      rankTracking={rankTracking}
      gridScans={gridScans.map((g) => ({
        ...g,
        pointsJson: g.pointsJson as LocalGridScanView['pointsJson'],
        competitorsJson: g.competitorsJson as LocalGridScanView['competitorsJson'],
        createdAt: g.createdAt.toISOString(),
      }))}
      cachedStatuses={cachedStatuses}
      budget={
        state.spend ?? {
          budgetMicroUsd: ctx.organization.monthlyApiBudgetCents * 10_000,
          spentMicroUsd: 0,
          remainingMicroUsd: ctx.organization.monthlyApiBudgetCents * 10_000,
        }
      }
      dataForSeoEnv={process.env.DATAFORSEO_ENV ?? 'sandbox'}
      estimatedCostsMicroUsd={PAID_COST_ESTIMATES_MICRO_USD}
      initialClusters={state.clusters.map((c) => ({
        id: c.id,
        seedKeyword: c.seedKeyword,
        clusterName: c.clusterName,
        primaryIntent: c.primaryIntent,
        pillarPageRecommendation: c.pillarPageRecommendation,
        keywordsJson: Array.isArray(c.keywordsJson)
          ? (c.keywordsJson as Array<{
              keyword: string;
              intent: string;
              modifierType: string;
              priority: string;
              suggestedTargetUrl: string;
            }>)
          : [],
        summary: c.summary,
        modelUsed: c.modelUsed,
        createdAt: c.createdAt.toISOString(),
      }))}
      gscTopQueries={state.gscTopQueries.map((q) => ({
        query: q.query,
        clicks: Number(q.clicks),
        impressions: Number(q.impressions),
        avgPosition: Number(q.avgPosition),
      }))}
    />
  );
}
