import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { globalKeywordCache, rankHistory, trackedKeywords } from '@seo/db/schema';
import { keywordHash, normalizeKeyword } from '@seo/providers';
import type { SessionContext } from './rbac';

/**
 * Typical organic click-through rate by position (desktop, 2024–25 industry curves,
 * rounded). Used only for the visibility score, the same idea as Semrush "Visibility":
 * the share of available clicks the site wins across its tracked keywords.
 */
const CTR_BY_POSITION = [0.28, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.018];
export function expectedCtr(position: number | null): number {
  if (!position || position < 1) return 0;
  if (position <= 10) return CTR_BY_POSITION[position - 1] ?? 0;
  if (position <= 20) return 0.01;
  return 0.002;
}

export interface RankTrackingKeyword {
  id: string;
  keyword: string;
  country: string;
  device: string;
  locationName: string | null;
  trackFrequency: string;
  isActive: boolean;
  isPriority: boolean;
  lastCheckedAt: string | null;
  latest: { position: number | null; url: string | null; date: string; source: string } | null;
  previousPosition: number | null;
  bestPosition: number | null;
  /** Our keyword difficulty (0–100) from the live top 10, if checked in the last 14 days. */
  difficulty: number | null;
  /** Oldest → newest, one point per check date (null = not in the checked depth). */
  series: Array<{ date: string; position: number | null }>;
}

export interface RankTrackingData {
  keywords: RankTrackingKeyword[];
  summary: {
    tracked: number;
    active: number;
    daily: number;
    top3: number;
    top10: number;
    top20: number;
    notRanking: number;
    improved: number;
    declined: number;
    avgPosition: number | null;
    visibilityPct: number;
  };
}

export async function loadRankTracking(ctx: SessionContext, projectId: string): Promise<RankTrackingData> {
  return withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
    const kws = await tx
      .select()
      .from(trackedKeywords)
      .where(eq(trackedKeywords.projectId, projectId))
      .orderBy(desc(trackedKeywords.isPriority), asc(trackedKeywords.keyword));

    const since = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    const history = kws.length
      ? await tx
          .select({
            trackedKeywordId: rankHistory.trackedKeywordId,
            checkedDate: rankHistory.checkedDate,
            position: rankHistory.position,
            rankingUrl: rankHistory.rankingUrl,
            source: rankHistory.source,
          })
          .from(rankHistory)
          .where(
            and(
              eq(rankHistory.projectId, projectId),
              inArray(rankHistory.trackedKeywordId, kws.map((k) => k.id)),
              gte(rankHistory.checkedDate, since)
            )
          )
          .orderBy(asc(rankHistory.checkedDate))
      : [];

    const kdHashes = new Map(
      kws.map((k) => [keywordHash(`kd:${normalizeKeyword(k.keyword)}`, k.country.toUpperCase(), k.language.toLowerCase()), k.id])
    );
    const kdRows = kdHashes.size
      ? await tx
          .select({ hash: globalKeywordCache.keywordHash, kd: globalKeywordCache.keywordDifficulty })
          .from(globalKeywordCache)
          .where(inArray(globalKeywordCache.keywordHash, [...kdHashes.keys()]))
      : [];
    const kdByKw = new Map<string, number>();
    for (const r of kdRows) {
      const id = kdHashes.get(r.hash);
      if (id && r.kd !== null) kdByKw.set(id, r.kd);
    }

    const byKw = new Map<string, typeof history>();
    for (const h of history) {
      const arr = byKw.get(h.trackedKeywordId) ?? [];
      arr.push(h);
      byKw.set(h.trackedKeywordId, arr);
    }

    const keywords: RankTrackingKeyword[] = kws.map((k) => {
      // One point per date; if two sources checked the same day, keep the better (lower) position.
      const perDate = new Map<string, (typeof history)[number]>();
      for (const h of byKw.get(k.id) ?? []) {
        const d = String(h.checkedDate);
        const prev = perDate.get(d);
        if (!prev || (h.position !== null && (prev.position === null || h.position < prev.position))) {
          perDate.set(d, h);
        }
      }
      const points = [...perDate.entries()].sort(([a], [b]) => a.localeCompare(b));
      const last = points.at(-1)?.[1] ?? null;
      const prev = points.at(-2)?.[1] ?? null;
      const ranked = points.map(([, p]) => p.position).filter((p): p is number => p !== null);
      return {
        id: k.id,
        keyword: k.keyword,
        country: k.country,
        device: k.device,
        locationName: k.locationName ?? null,
        trackFrequency: k.trackFrequency,
        isActive: k.isActive,
        isPriority: k.isPriority,
        lastCheckedAt: k.lastCheckedAt ? k.lastCheckedAt.toISOString() : null,
        latest: last
          ? { position: last.position, url: last.rankingUrl, date: String(last.checkedDate), source: last.source }
          : null,
        previousPosition: prev?.position ?? null,
        bestPosition: ranked.length ? Math.min(...ranked) : null,
        difficulty: kdByKw.get(k.id) ?? null,
        series: points.slice(-30).map(([date, p]) => ({ date, position: p.position })),
      };
    });

    const checked = keywords.filter((k) => k.latest);
    const positions = checked.map((k) => k.latest!.position).filter((p): p is number => p !== null);
    const improved = checked.filter(
      (k) => k.latest!.position !== null && (k.previousPosition === null ? false : k.latest!.position < k.previousPosition)
    ).length;
    const declined = checked.filter(
      (k) =>
        k.previousPosition !== null && (k.latest!.position === null || k.latest!.position > k.previousPosition)
    ).length;
    const visibility =
      checked.length > 0
        ? checked.reduce((s, k) => s + expectedCtr(k.latest!.position), 0) / (checked.length * expectedCtr(1))
        : 0;

    return {
      keywords,
      summary: {
        tracked: keywords.length,
        active: keywords.filter((k) => k.isActive).length,
        daily: keywords.filter((k) => k.isActive && k.trackFrequency === 'daily').length,
        top3: positions.filter((p) => p <= 3).length,
        top10: positions.filter((p) => p <= 10).length,
        top20: positions.filter((p) => p <= 20).length,
        notRanking: checked.length - positions.length,
        improved,
        declined,
        avgPosition: positions.length
          ? Number((positions.reduce((s, p) => s + p, 0) / positions.length).toFixed(1))
          : null,
        visibilityPct: Number((visibility * 100).toFixed(1)),
      },
    };
  });
}
