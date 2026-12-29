import { and, desc, eq, gte, isNotNull, lt, sql } from 'drizzle-orm';
import {
  computeSeoOutcomeScore,
  getAppDb,
  recordPlatformIncident,
  withTenantContext,
  type Database,
} from '@seo/db';
import {
  gscDimensionDaily,
  gscSiteDaily,
  projects,
  seoOutcomeLedger,
  seoTasks,
} from '@seo/db/schema';

function formatIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Evaluates pre-14d vs post-14d organic Search Console deltas for completed
 * SEO tasks and persists win/neutral/regression telemetry into `seo_outcome_ledger`.
 */
export async function evaluateSeoOutcomesForOrg(
  tx: Database,
  organizationId: string,
  projectId?: string
): Promise<{ evaluatedCount: number; wins: number; regressions: number }> {
  const completedTasks = await tx
    .select()
    .from(seoTasks)
    .where(
      and(
        eq(seoTasks.organizationId, organizationId),
        ...(projectId ? [eq(seoTasks.projectId, projectId)] : []),
        isNotNull(seoTasks.completedAt)
      )
    )
    .orderBy(desc(seoTasks.completedAt))
    .limit(40);

  let evaluatedCount = 0;
  let wins = 0;
  let regressions = 0;

  for (const task of completedTasks) {
    if (!task.completedAt) continue;
    const completedMs = new Date(task.completedAt).getTime();
    // Require at least 3 days post-completion before measuring any delta
    if (Date.now() - completedMs < 3 * 86_400_000) continue;

    const preStart = formatIsoDate(new Date(completedMs - 14 * 86_400_000));
    const midDate = formatIsoDate(new Date(completedMs));
    const postEnd = formatIsoDate(new Date(completedMs + 14 * 86_400_000));

    let preAgg: { clicks: number; impressions: number; ctrSum: number; posSum: number; rows: number } | null = null;
    let postAgg: { clicks: number; impressions: number; ctrSum: number; posSum: number; rows: number } | null = null;

    if (task.targetUrl) {
      const [preRow] = await tx
        .select({
          clicks: sql<number>`coalesce(sum(${gscDimensionDaily.clicks}), 0)::int`,
          impressions: sql<number>`coalesce(sum(${gscDimensionDaily.impressions}), 0)::int`,
          ctrSum: sql<number>`coalesce(avg(${gscDimensionDaily.ctr}), 0)::float`,
          posSum: sql<number>`coalesce(avg(${gscDimensionDaily.avgPosition}), 0)::float`,
          rows: sql<number>`count(*)::int`,
        })
        .from(gscDimensionDaily)
        .where(
          and(
            eq(gscDimensionDaily.projectId, task.projectId),
            eq(gscDimensionDaily.dimension, 'page'),
            eq(gscDimensionDaily.dimensionValue, task.targetUrl),
            gte(gscDimensionDaily.metricDate, preStart),
            lt(gscDimensionDaily.metricDate, midDate)
          )
        );
      const [postRow] = await tx
        .select({
          clicks: sql<number>`coalesce(sum(${gscDimensionDaily.clicks}), 0)::int`,
          impressions: sql<number>`coalesce(sum(${gscDimensionDaily.impressions}), 0)::int`,
          ctrSum: sql<number>`coalesce(avg(${gscDimensionDaily.ctr}), 0)::float`,
          posSum: sql<number>`coalesce(avg(${gscDimensionDaily.avgPosition}), 0)::float`,
          rows: sql<number>`count(*)::int`,
        })
        .from(gscDimensionDaily)
        .where(
          and(
            eq(gscDimensionDaily.projectId, task.projectId),
            eq(gscDimensionDaily.dimension, 'page'),
            eq(gscDimensionDaily.dimensionValue, task.targetUrl),
            gte(gscDimensionDaily.metricDate, midDate),
            lt(gscDimensionDaily.metricDate, postEnd)
          )
        );
      if ((preRow?.rows ?? 0) > 0 && (postRow?.rows ?? 0) > 0) {
        preAgg = preRow!;
        postAgg = postRow!;
      }
    }

    if (!preAgg || !postAgg) {
      const [preSite] = await tx
        .select({
          clicks: sql<number>`coalesce(sum(${gscSiteDaily.clicks}), 0)::int`,
          impressions: sql<number>`coalesce(sum(${gscSiteDaily.impressions}), 0)::int`,
          ctrSum: sql<number>`coalesce(avg(${gscSiteDaily.ctr}), 0)::float`,
          posSum: sql<number>`coalesce(avg(${gscSiteDaily.avgPosition}), 0)::float`,
          rows: sql<number>`count(*)::int`,
        })
        .from(gscSiteDaily)
        .where(
          and(
            eq(gscSiteDaily.projectId, task.projectId),
            eq(gscSiteDaily.country, '*'),
            gte(gscSiteDaily.metricDate, preStart),
            lt(gscSiteDaily.metricDate, midDate)
          )
        );
      const [postSite] = await tx
        .select({
          clicks: sql<number>`coalesce(sum(${gscSiteDaily.clicks}), 0)::int`,
          impressions: sql<number>`coalesce(sum(${gscSiteDaily.impressions}), 0)::int`,
          ctrSum: sql<number>`coalesce(avg(${gscSiteDaily.ctr}), 0)::float`,
          posSum: sql<number>`coalesce(avg(${gscSiteDaily.avgPosition}), 0)::float`,
          rows: sql<number>`count(*)::int`,
        })
        .from(gscSiteDaily)
        .where(
          and(
            eq(gscSiteDaily.projectId, task.projectId),
            eq(gscSiteDaily.country, '*'),
            gte(gscSiteDaily.metricDate, midDate),
            lt(gscSiteDaily.metricDate, postEnd)
          )
        );
      if ((preSite?.rows ?? 0) === 0 || (postSite?.rows ?? 0) === 0) continue;
      preAgg = preSite!;
      postAgg = postSite!;
    }

    const { effectivenessScore, verdict } = computeSeoOutcomeScore({
      baselineClicks: preAgg.clicks,
      postClicks: postAgg.clicks,
      baselineCtr: Number(preAgg.ctrSum ?? 0),
      postCtr: Number(postAgg.ctrSum ?? 0),
      baselinePosition: Number(preAgg.posSum ?? 0),
      postPosition: Number(postAgg.posSum ?? 0),
    });

    await tx
      .insert(seoOutcomeLedger)
      .values({
        organizationId,
        projectId: task.projectId,
        taskId: task.id,
        targetUrl: task.targetUrl,
        changeCategory: task.category,
        baselineClicks: preAgg.clicks,
        baselineImpressions: preAgg.impressions,
        baselineCtr: Number(preAgg.ctrSum ?? 0).toFixed(4),
        baselinePosition: Number(preAgg.posSum ?? 0).toFixed(2),
        postClicks: postAgg.clicks,
        postImpressions: postAgg.impressions,
        postCtr: Number(postAgg.ctrSum ?? 0).toFixed(4),
        postPosition: Number(postAgg.posSum ?? 0).toFixed(2),
        windowDays: 14,
        effectivenessScore,
        verdict,
        measuredAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [seoOutcomeLedger.taskId, seoOutcomeLedger.windowDays],
        set: {
          postClicks: postAgg.clicks,
          postImpressions: postAgg.impressions,
          postCtr: Number(postAgg.ctrSum ?? 0).toFixed(4),
          postPosition: Number(postAgg.posSum ?? 0).toFixed(2),
          effectivenessScore,
          verdict,
          measuredAt: new Date(),
        },
      });

    evaluatedCount++;
    if (verdict === 'win') wins++;
    if (verdict === 'regression') regressions++;
  }

  return { evaluatedCount, wins, regressions };
}

export interface CategoryWinRateStat {
  total: number;
  wins: number;
  winRatePct: number;
  avgScore: number;
}

/**
 * Summarizes 14-day Search Console measured win rates by SEO task category
 * so agency teams can prioritize high-impact work first.
 */
export async function loadSeoWinRatesByCategory(
  tx: Database,
  organizationId: string
): Promise<Record<string, CategoryWinRateStat>> {
  const rows = await tx
    .select({
      category: seoOutcomeLedger.changeCategory,
      verdict: seoOutcomeLedger.verdict,
      score: seoOutcomeLedger.effectivenessScore,
    })
    .from(seoOutcomeLedger)
    .where(eq(seoOutcomeLedger.organizationId, organizationId));

  const map: Record<string, { total: number; wins: number; scoreSum: number }> = {};
  for (const r of rows) {
    const key = r.category;
    const entry = map[key] ?? { total: 0, wins: 0, scoreSum: 0 };
    entry.total += 1;
    if (r.verdict === 'win') entry.wins += 1;
    entry.scoreSum += Number(r.score ?? 50);
    map[key] = entry;
  }

  const result: Record<string, CategoryWinRateStat> = {};
  for (const [k, v] of Object.entries(map)) {
    result[k] = {
      total: v.total,
      wins: v.wins,
      winRatePct: Math.round((v.wins / v.total) * 100),
      avgScore: Math.round(v.scoreSum / v.total),
    };
  }
  return result;
}

/**
 * Best-effort masked incident capture so unexpected 500 API exceptions get
 * deduplicated in `platform_incidents` for self-healing triage.
 */
export async function captureServerIncidentSafe(input: {
  organizationId?: string | null;
  suite: 'seo' | 'security' | 'platform';
  source: 'api_5xx' | 'worker_exception' | 'client_error' | 'hydration_mismatch';
  routeOrWorker: string;
  err: unknown;
}) {
  try {
    const db = getAppDb();
    let orgId = input.organizationId ?? null;
    if (!orgId) {
      const [firstProj] = await db
        .select({ organizationId: projects.organizationId })
        .from(projects)
        .limit(1);
      orgId = firstProj?.organizationId ?? null;
    }
    if (!orgId) return;

    const msg = input.err instanceof Error ? input.err.message : String(input.err);
    await withTenantContext(
      { orgId, userId: 'system-evolve', role: 'agency_super_admin' },
      async (tx) => {
        await recordPlatformIncident(tx, {
          organizationId: orgId!,
          suite: input.suite,
          source: input.source,
          severity: 'high',
          routeOrWorker: input.routeOrWorker,
          message: msg,
        });
      }
    );
  } catch {
    // never cascade incident-logging failures
  }
}
