import { and, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { gscDailyMetrics, trackedKeywords } from '@seo/db/schema';
import { latestGscDate, rangeEnding } from './google-windows';
import type { SessionContext } from './rbac';

export type RankTier = 'tier_a_gsc_free' | 'tier_b_weekly' | 'tier_c_daily';
export type GscRankBucket = 'all' | 'top3' | 'page1' | 'striking' | 'page2plus';

export interface GscTrackedQueryRow {
  query: string;
  topPage: string;
  clicks28d: number;
  impressions28d: number;
  ctrPct: number;
  avgPosition: number;
  prevAvgPosition: number | null;
  positionDelta: number | null;
  bucket: Exclude<GscRankBucket, 'all'>;
  assignedTier: RankTier;
  isManuallyTracked: boolean;
}

export interface HybridRankExplorerData {
  totalGscQueries: number;
  counts: {
    top3: number;
    page1: number;
    striking: number;
    page2plus: number;
    tierCDaily: number;
    tierBWeekly: number;
  };
  queries: GscTrackedQueryRow[];
}

export function classifyGscRankBucket(
  avgPosition: number
): Exclude<GscRankBucket, 'all'> {
  if (avgPosition <= 3.5) return 'top3';
  if (avgPosition <= 10.5) return 'page1';
  if (avgPosition <= 25.5) return 'striking';
  return 'page2plus';
}

/** Striking distance as the spec defines it: average position #4–#25 (overlaps "Page 1"). */
export function isStrikingDistance(avgPosition: number): boolean {
  return avgPosition > 3.5 && avgPosition <= 25.5;
}

export function classifyHybridTier(
  avgPosition: number,
  isPriority: boolean,
  trackFrequency?: string | null
): RankTier {
  if (isPriority || trackFrequency === 'daily') return 'tier_c_daily';
  if (
    trackFrequency === 'weekly' ||
    (avgPosition >= 4 && avgPosition <= 25.5)
  ) {
    return 'tier_b_weekly';
  }
  return 'tier_a_gsc_free';
}

export async function loadUnlimitedGscRankExplorer(
  ctx: SessionContext,
  projectId: string,
  opts: { search?: string; bucket?: GscRankBucket; limit?: number } = {}
): Promise<HybridRankExplorerData> {
  const search = opts.search?.trim().toLowerCase() ?? '';
  const bucketFilter = opts.bucket ?? 'all';
  const limit = Math.min(250, Math.max(10, opts.limit ?? 100));

  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const latest = await latestGscDate(tx, projectId);
      const current = rangeEnding(latest, 28);
      const prevEnd = new Date(`${current.start}T00:00:00.000Z`);
      prevEnd.setUTCDate(prevEnd.getUTCDate() - 1);
      const prevStart = new Date(prevEnd);
      prevStart.setUTCDate(prevStart.getUTCDate() - 27);
      const prevStartIso = prevStart.toISOString().slice(0, 10);
      const prevEndIso = prevEnd.toISOString().slice(0, 10);

      const trackedRows = await tx
        .select({
          keyword: trackedKeywords.keyword,
          isPriority: trackedKeywords.isPriority,
          trackFrequency: trackedKeywords.trackFrequency,
        })
        .from(trackedKeywords)
        .where(eq(trackedKeywords.projectId, projectId));

      const trackedMap = new Map(
        trackedRows.map((r) => [r.keyword.trim().toLowerCase(), r])
      );

      const currentRows = await tx
        .select({
          query: gscDailyMetrics.query,
          // The page that earned the most clicks (then impressions) for this query.
          topPage: sql<string>`(ARRAY_AGG(${gscDailyMetrics.page} ORDER BY ${gscDailyMetrics.clicks} DESC, ${gscDailyMetrics.impressions} DESC))[1]`,
          clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
          impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
          avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscDailyMetrics.avgPosition} * GREATEST(${gscDailyMetrics.impressions}, 1)) / NULLIF(SUM(GREATEST(${gscDailyMetrics.impressions}, 1)), 0))::numeric, 1), 0)::float`,
        })
        .from(gscDailyMetrics)
        .where(
          and(
            eq(gscDailyMetrics.projectId, projectId),
            gte(gscDailyMetrics.metricDate, current.start),
            lte(gscDailyMetrics.metricDate, current.end)
          )
        )
        .groupBy(gscDailyMetrics.query)
        .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`), desc(sql`SUM(${gscDailyMetrics.clicks})`))
        .limit(1000);

      const prevRows = await tx
        .select({
          query: gscDailyMetrics.query,
          avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscDailyMetrics.avgPosition} * GREATEST(${gscDailyMetrics.impressions}, 1)) / NULLIF(SUM(GREATEST(${gscDailyMetrics.impressions}, 1)), 0))::numeric, 1), 0)::float`,
        })
        .from(gscDailyMetrics)
        .where(
          and(
            eq(gscDailyMetrics.projectId, projectId),
            gte(gscDailyMetrics.metricDate, prevStartIso),
            lt(gscDailyMetrics.metricDate, current.start),
            lte(gscDailyMetrics.metricDate, prevEndIso)
          )
        )
        .groupBy(gscDailyMetrics.query);

      const prevMap = new Map(prevRows.map((p) => [p.query.toLowerCase(), Number(p.avgPosition)]));

      const counts = {
        top3: 0,
        page1: 0,
        striking: 0,
        page2plus: 0,
        tierCDaily: trackedRows.filter((t) => t.isPriority || t.trackFrequency === 'daily').length,
        tierBWeekly: trackedRows.filter((t) => !t.isPriority && t.trackFrequency === 'weekly').length,
      };

      const mapped: GscTrackedQueryRow[] = [];
      for (const r of currentRows) {
        const q = r.query.trim();
        if (!q) continue;
        const pos = Number(r.avgPosition ?? 0);
        const bucket = classifyGscRankBucket(pos);
        const striking = isStrikingDistance(pos);
        // Page buckets are exclusive; "striking" (#4–#25) is counted on its own and overlaps.
        if (bucket !== 'striking') counts[bucket] += 1;
        if (striking) counts.striking += 1;

        if (search && !q.toLowerCase().includes(search) && !r.topPage.toLowerCase().includes(search)) {
          continue;
        }
        if (bucketFilter === 'striking' ? !striking : bucketFilter !== 'all' && bucket !== bucketFilter) {
          continue;
        }

        const prevPos = prevMap.get(q.toLowerCase()) ?? null;
        const posDelta =
          prevPos !== null && pos > 0 ? Number((prevPos - pos).toFixed(1)) : null;
        const tracked = trackedMap.get(q.toLowerCase());
        const tier = classifyHybridTier(
          pos,
          Boolean(tracked?.isPriority),
          tracked?.trackFrequency
        );

        mapped.push({
          query: q,
          topPage: r.topPage,
          clicks28d: Number(r.clicks),
          impressions28d: Number(r.impressions),
          ctrPct:
            r.impressions > 0
              ? Number(((Number(r.clicks) / Number(r.impressions)) * 100).toFixed(1))
              : 0,
          avgPosition: pos,
          prevAvgPosition: prevPos,
          positionDelta: posDelta,
          bucket,
          assignedTier: tier,
          isManuallyTracked: Boolean(tracked),
        });
      }

      return {
        totalGscQueries: currentRows.length,
        counts,
        queries: mapped.slice(0, limit),
      };
    }
  );
}
