import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { Database } from '@seo/db';
import { gscDailyMetrics, seoTasks } from '@seo/db/schema';

export interface TaskRoiWindowMetrics {
  clicks: number;
  impressions: number;
  avgPosition: number | null;
  daysWithData: number;
}

export interface TaskRoiItem {
  taskId: string;
  title: string;
  category: string;
  completedAt: string;
  targetUrl: string | null;
  targetKeyword: string | null;
  before: TaskRoiWindowMetrics;
  after: TaskRoiWindowMetrics;
  projected14dClickDelta: number;
  projected14dImpressionDelta: number;
  positionDelta: number | null;
  estimatedMonthlyValueLift: number;
  outcome: 'positive' | 'neutral' | 'negative' | 'measuring';
}

export interface TaskRoiSummary {
  totalCompletedTracked: number;
  netClicksGain14d: number;
  netImpressionsGain14d: number;
  estimatedValueLiftMonthly: number;
  items: TaskRoiItem[];
}

export function addUtcDaysIso(dateIso: string, deltaDays: number): string {
  const d = new Date(`${dateIso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Computes normalized 14-day click/impression deltas and rank movement from
 * pre-completion vs post-completion GSC metrics.
 */
export function computeTaskRoiDelta(params: {
  before: TaskRoiWindowMetrics;
  after: TaskRoiWindowMetrics;
  avgConversionValueCents: number;
}): {
  projected14dClickDelta: number;
  projected14dImpressionDelta: number;
  positionDelta: number | null;
  estimatedMonthlyValueLift: number;
  outcome: 'positive' | 'neutral' | 'negative' | 'measuring';
} {
  const { before, after, avgConversionValueCents } = params;

  if (after.daysWithData < 3 || (before.impressions === 0 && after.impressions === 0)) {
    return {
      projected14dClickDelta: after.clicks - before.clicks,
      projected14dImpressionDelta: after.impressions - before.impressions,
      positionDelta:
        before.avgPosition !== null && after.avgPosition !== null
          ? Number((before.avgPosition - after.avgPosition).toFixed(1))
          : null,
      estimatedMonthlyValueLift: 0,
      outcome: 'measuring',
    };
  }

  const beforeRateClicks = before.clicks / Math.max(1, Math.min(14, before.daysWithData || 14));
  const afterRateClicks = after.clicks / Math.max(1, Math.min(14, after.daysWithData));
  const projected14dClickDelta = Math.round((afterRateClicks - beforeRateClicks) * 14);

  const beforeRateImpr =
    before.impressions / Math.max(1, Math.min(14, before.daysWithData || 14));
  const afterRateImpr = after.impressions / Math.max(1, Math.min(14, after.daysWithData));
  const projected14dImpressionDelta = Math.round((afterRateImpr - beforeRateImpr) * 14);

  const positionDelta =
    before.avgPosition !== null && after.avgPosition !== null
      ? Number((before.avgPosition - after.avgPosition).toFixed(1))
      : null;

  // Conservative 3% organic click -> conversion attribution, only when the project has a
  // conversion value set. Without one we show no dollar figure rather than an invented one.
  const estimatedMonthlyValueLift =
    avgConversionValueCents > 0
      ? Math.round(projected14dClickDelta * (30 / 14) * 0.03 * (avgConversionValueCents / 100))
      : 0;

  const outcome: 'positive' | 'neutral' | 'negative' =
    projected14dClickDelta > 0 || (positionDelta !== null && positionDelta >= 1)
      ? 'positive'
      : projected14dClickDelta < 0 && (positionDelta === null || positionDelta < -1)
        ? 'negative'
        : 'neutral';

  return {
    projected14dClickDelta,
    projected14dImpressionDelta,
    positionDelta,
    estimatedMonthlyValueLift,
    outcome,
  };
}

/**
 * Path used to match a task's target URL against GSC pages: lower-case, no query string or
 * fragment, no trailing slash (the homepage is ''). Exact match, never a suffix match, so
 * '/parts' does not pick up '/truck/parts' and '/' does not pick up every page.
 */
export function normalizeUrlMatchPath(rawUrl: string): string {
  let path: string;
  try {
    path = new URL(rawUrl.trim()).pathname;
  } catch {
    path = rawUrl.trim().replace(/^[a-z]+:\/\/[^/]+/i, '').split(/[?#]/)[0] ?? '';
  }
  return path.toLowerCase().replace(/\/+$/, '');
}

export async function loadTaskRoiAttribution(
  tx: Database,
  params: {
    projectId: string;
    latestGscDateIso: string;
    avgConversionValueCents: number;
    clientOnly?: boolean;
  }
): Promise<TaskRoiSummary> {
  const completedRows = await tx
    .select({
      id: seoTasks.id,
      title: seoTasks.title,
      category: seoTasks.category,
      completedAt: seoTasks.completedAt,
      targetUrl: seoTasks.targetUrl,
      targetKeyword: seoTasks.targetKeyword,
      clientVisible: seoTasks.clientVisible,
    })
    .from(seoTasks)
    .where(
      and(
        eq(seoTasks.projectId, params.projectId),
        eq(seoTasks.status, 'done'),
        ...(params.clientOnly ? [eq(seoTasks.clientVisible, true)] : [])
      )
    )
    .orderBy(desc(seoTasks.completedAt))
    .limit(12);

  const eligible = completedRows.filter(
    (r) => r.completedAt && (Boolean(r.targetUrl) || Boolean(r.targetKeyword))
  );

  if (eligible.length === 0) {
    return {
      totalCompletedTracked: 0,
      netClicksGain14d: 0,
      netImpressionsGain14d: 0,
      estimatedValueLiftMonthly: 0,
      items: [],
    };
  }

  async function queryWindow(
    startDate: string,
    endDate: string,
    targetUrl: string | null,
    targetKeyword: string | null
  ): Promise<TaskRoiWindowMetrics> {
    if (startDate > endDate) {
      return { clicks: 0, impressions: 0, avgPosition: null, daysWithData: 0 };
    }
    const urlPath = targetUrl ? normalizeUrlMatchPath(targetUrl) : null;
    const kwLower = targetKeyword ? targetKeyword.trim().toLowerCase() : null;

    // Same normalisation in SQL: drop scheme+host, query/fragment and trailing slashes.
    const pagePath = sql`RTRIM(SPLIT_PART(SPLIT_PART(REGEXP_REPLACE(LOWER(${gscDailyMetrics.page}), '^[a-z]+://[^/]+', ''), '?', 1), '#', 1), '/')`;
    const filterCond =
      urlPath !== null && kwLower
        ? sql`(${pagePath} = ${urlPath} OR LOWER(${gscDailyMetrics.query}) = ${kwLower})`
        : urlPath !== null
          ? sql`${pagePath} = ${urlPath}`
          : sql`LOWER(${gscDailyMetrics.query}) = ${kwLower ?? ''}`;

    const [agg] = await tx
      .select({
        clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
        impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
        avgPosition: sql<number | null>`ROUND((SUM(${gscDailyMetrics.avgPosition} * GREATEST(${gscDailyMetrics.impressions}, 1)) / NULLIF(SUM(GREATEST(${gscDailyMetrics.impressions}, 1)), 0))::numeric, 1)::float`,
        daysWithData: sql<number>`COUNT(DISTINCT ${gscDailyMetrics.metricDate})::int`,
      })
      .from(gscDailyMetrics)
      .where(
        and(
          eq(gscDailyMetrics.projectId, params.projectId),
          gte(gscDailyMetrics.metricDate, startDate),
          lte(gscDailyMetrics.metricDate, endDate),
          filterCond
        )
      );

    return {
      clicks: Number(agg?.clicks ?? 0),
      impressions: Number(agg?.impressions ?? 0),
      avgPosition: agg?.avgPosition !== null && agg?.avgPosition !== undefined ? Number(agg.avgPosition) : null,
      daysWithData: Number(agg?.daysWithData ?? 0),
    };
  }

  const items: TaskRoiItem[] = [];
  for (const task of eligible.slice(0, 8)) {
    const completedDate = task.completedAt!.toISOString().slice(0, 10);
    const beforeStart = addUtcDaysIso(completedDate, -14);
    const beforeEnd = addUtcDaysIso(completedDate, -1);
    const afterStart = completedDate;
    const rawAfterEnd = addUtcDaysIso(completedDate, 13);
    const afterEnd = rawAfterEnd < params.latestGscDateIso ? rawAfterEnd : params.latestGscDateIso;

    const [before, after] = await Promise.all([
      queryWindow(beforeStart, beforeEnd, task.targetUrl, task.targetKeyword),
      queryWindow(afterStart, afterEnd, task.targetUrl, task.targetKeyword),
    ]);

    const delta = computeTaskRoiDelta({
      before,
      after,
      avgConversionValueCents: params.avgConversionValueCents,
    });

    items.push({
      taskId: task.id,
      title: task.title,
      category: task.category,
      completedAt: task.completedAt!.toISOString(),
      targetUrl: task.targetUrl,
      targetKeyword: task.targetKeyword,
      before,
      after,
      ...delta,
    });
  }

  const measured = items.filter((i) => i.outcome !== 'measuring');
  return {
    totalCompletedTracked: items.length,
    netClicksGain14d: measured.reduce((s, i) => s + i.projected14dClickDelta, 0),
    netImpressionsGain14d: measured.reduce((s, i) => s + i.projected14dImpressionDelta, 0),
    estimatedValueLiftMonthly: measured.reduce((s, i) => s + i.estimatedMonthlyValueLift, 0),
    items,
  };
}
