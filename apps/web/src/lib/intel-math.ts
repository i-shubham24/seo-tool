/**
 * Pure helpers for the Competitors page (spec 15): organic share of voice from rank checks,
 * keyword-gap buckets from DataForSEO pairwise intersections, and free competitor
 * suggestions from tracked-keyword SERPs. No I/O here, so it is unit-tested directly.
 */
import type { KeywordPairRow } from '@seo/providers';

/** Click-through share by organic position (industry average curve, rounded). */
const CTR_BY_POSITION: Record<number, number> = {
  1: 0.28,
  2: 0.15,
  3: 0.11,
  4: 0.08,
  5: 0.07,
  6: 0.05,
  7: 0.04,
  8: 0.03,
  9: 0.03,
  10: 0.025,
};

export function ctrForPosition(pos: number | null | undefined): number {
  if (!pos || pos < 1) return 0;
  if (pos <= 10) return CTR_BY_POSITION[Math.round(pos)] ?? 0.025;
  if (pos <= 20) return 0.01;
  return 0;
}

/** True when `resultDomain` is `domain` or one of its subdomains. */
export function domainMatches(resultDomain: string, domain: string): boolean {
  const r = resultDomain.toLowerCase().replace(/^www\./, '');
  const d = domain.toLowerCase().replace(/^www\./, '');
  return r === d || r.endsWith(`.${d}`);
}

export interface KeywordSerpSnapshot {
  keywordId: string;
  checkedDate: string;
  topResults: Array<{ domain: string; rank: number }>;
}

export interface ShareOfVoiceRow {
  domain: string;
  isClient: boolean;
  /** 0–100: 100 means position 1 for every tracked keyword. */
  visibility: number;
  keywordsRanked: number;
  top3: number;
  top10: number;
  avgPosition: number | null;
}

/** Latest snapshot per keyword (newest checked date wins). */
export function latestPerKeyword(snaps: KeywordSerpSnapshot[]): KeywordSerpSnapshot[] {
  const best = new Map<string, KeywordSerpSnapshot>();
  for (const s of snaps) {
    if (s.topResults.length === 0) continue;
    const cur = best.get(s.keywordId);
    if (!cur || s.checkedDate > cur.checkedDate) best.set(s.keywordId, s);
  }
  return Array.from(best.values());
}

function bestRankFor(snap: KeywordSerpSnapshot, domain: string): number | null {
  let best: number | null = null;
  for (const r of snap.topResults) {
    if (domainMatches(r.domain, domain) && (best === null || r.rank < best)) best = r.rank;
  }
  return best;
}

export function computeShareOfVoice(
  snaps: KeywordSerpSnapshot[],
  domains: Array<{ domain: string; isClient: boolean }>
): ShareOfVoiceRow[] {
  const latest = latestPerKeyword(snaps);
  const total = latest.length;
  return domains
    .map(({ domain, isClient }) => {
      let ctrSum = 0;
      let ranked = 0;
      let top3 = 0;
      let top10 = 0;
      let posSum = 0;
      for (const snap of latest) {
        const rank = bestRankFor(snap, domain);
        if (rank === null) continue;
        ranked += 1;
        posSum += rank;
        if (rank <= 3) top3 += 1;
        if (rank <= 10) top10 += 1;
        ctrSum += ctrForPosition(rank);
      }
      const max = total * ctrForPosition(1);
      return {
        domain,
        isClient,
        visibility: max > 0 ? Math.round((ctrSum / max) * 1000) / 10 : 0,
        keywordsRanked: ranked,
        top3,
        top10,
        avgPosition: ranked > 0 ? Math.round((posSum / ranked) * 10) / 10 : null,
      };
    })
    .sort((a, b) => b.visibility - a.visibility);
}

/** Daily visibility per domain (only dates where at least one keyword was checked). */
export function shareOfVoiceTrend(
  snaps: KeywordSerpSnapshot[],
  domains: string[],
  maxDays = 30
): Array<Record<string, number | string>> {
  const byDate = new Map<string, Map<string, KeywordSerpSnapshot>>();
  for (const s of snaps) {
    if (s.topResults.length === 0) continue;
    const m = byDate.get(s.checkedDate) ?? new Map<string, KeywordSerpSnapshot>();
    m.set(s.keywordId, s);
    byDate.set(s.checkedDate, m);
  }
  const dates = Array.from(byDate.keys()).sort().slice(-maxDays);
  return dates.map((date) => {
    const daySnaps = Array.from(byDate.get(date)!.values());
    const point: Record<string, number | string> = { date };
    const max = daySnaps.length * ctrForPosition(1);
    for (const d of domains) {
      let ctr = 0;
      for (const snap of daySnaps) ctr += ctrForPosition(bestRankFor(snap, d));
      point[d] = max > 0 ? Math.round((ctr / max) * 1000) / 10 : 0;
    }
    return point;
  });
}

/** Big platforms that show up everywhere and are not useful "competitors". */
const GENERIC_DOMAINS = [
  'google.com', 'youtube.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'pinterest.com',
  'reddit.com', 'quora.com', 'wikipedia.org', 'amazon.com', 'amazon.com.au', 'ebay.com', 'ebay.com.au',
  'gumtree.com.au', 'yelp.com', 'tiktok.com', 'x.com', 'twitter.com', 'yellowpages.com.au',
  'truelocal.com.au', 'justdial.com', 'indiamart.com', 'tripadvisor.com', 'apple.com', 'medium.com',
];

export function isGenericDomain(domain: string): boolean {
  return GENERIC_DOMAINS.some((g) => domainMatches(domain, g));
}

export interface SerpCompetitorSuggestion {
  domain: string;
  /** Tracked keywords where this domain is in the top 10. */
  keywords: number;
  avgPosition: number;
}

/** Domains that most often rank top 10 for your tracked keywords ($0). */
export function suggestCompetitorsFromSerps(
  snaps: KeywordSerpSnapshot[],
  exclude: string[],
  max = 10
): SerpCompetitorSuggestion[] {
  const stats = new Map<string, { keywords: number; posSum: number }>();
  for (const snap of latestPerKeyword(snaps)) {
    const seen = new Set<string>();
    for (const r of snap.topResults) {
      if (r.rank > 10) continue;
      const d = r.domain.toLowerCase().replace(/^www\./, '');
      if (!d || seen.has(d)) continue;
      if (exclude.some((e) => domainMatches(d, e)) || isGenericDomain(d)) continue;
      seen.add(d);
      const s = stats.get(d) ?? { keywords: 0, posSum: 0 };
      s.keywords += 1;
      s.posSum += r.rank;
      stats.set(d, s);
    }
  }
  return Array.from(stats.entries())
    .map(([domain, s]) => ({ domain, keywords: s.keywords, avgPosition: Math.round((s.posSum / s.keywords) * 10) / 10 }))
    .sort((a, b) => b.keywords - a.keywords || a.avgPosition - b.avgPosition)
    .slice(0, max);
}

// ----------------------------------------------------------------------------
// Keyword gap
// ----------------------------------------------------------------------------

export type GapBucket = 'missing' | 'untapped' | 'weak' | 'strong' | 'shared';

export interface GapRow {
  keyword: string;
  searchVolume: number | null;
  keywordDifficulty: number | null;
  intent: string | null;
  cpcUsd: number | null;
  clientPosition: number | null;
  clientUrl: string | null;
  /** Position per competitor domain (null = not in the competitor's results). */
  competitorPositions: Record<string, number | null>;
  bucket: GapBucket;
}

export interface CompetitorGapInput {
  competitor: string;
  /** intersections=true: first = you, second = competitor. */
  shared: KeywordPairRow[];
  /** intersections=false: first = competitor (you don't rank). */
  missing: KeywordPairRow[];
}

/**
 * Buckets (non-overlapping):
 * - missing:  you don't rank, every compared competitor does
 * - untapped: you don't rank, some (not all) competitors do
 * - strong:   you rank better than every competitor that ranks
 * - weak:     you rank worse than every competitor that ranks
 * - shared:   you rank, mixed against competitors
 */
export function buildKeywordGap(inputs: CompetitorGapInput[]): GapRow[] {
  const competitors = inputs.map((i) => i.competitor);
  const rows = new Map<string, Omit<GapRow, 'bucket'>>();

  const ensure = (r: KeywordPairRow) => {
    const key = r.keyword.toLowerCase().trim();
    let row = rows.get(key);
    if (!row) {
      row = {
        keyword: r.keyword,
        searchVolume: r.searchVolume,
        keywordDifficulty: r.keywordDifficulty,
        intent: r.intent,
        cpcUsd: r.cpcUsd,
        clientPosition: null,
        clientUrl: null,
        competitorPositions: Object.fromEntries(competitors.map((c) => [c, null])),
      };
      rows.set(key, row);
    }
    return row;
  };

  for (const input of inputs) {
    for (const r of input.shared) {
      const row = ensure(r);
      if (r.firstPosition !== null && (row.clientPosition === null || r.firstPosition < row.clientPosition)) {
        row.clientPosition = r.firstPosition;
        row.clientUrl = r.firstUrl;
      }
      row.competitorPositions[input.competitor] = r.secondPosition;
    }
    for (const r of input.missing) {
      const row = ensure(r);
      row.competitorPositions[input.competitor] = r.firstPosition;
    }
  }

  const out: GapRow[] = [];
  for (const row of rows.values()) {
    const ranking = Object.values(row.competitorPositions).filter((p): p is number => p !== null);
    if (ranking.length === 0) continue;
    let bucket: GapBucket;
    if (row.clientPosition === null) {
      bucket = ranking.length === competitors.length ? 'missing' : 'untapped';
    } else if (ranking.every((p) => row.clientPosition! < p)) {
      bucket = 'strong';
    } else if (ranking.every((p) => row.clientPosition! > p)) {
      bucket = 'weak';
    } else {
      bucket = 'shared';
    }
    out.push({ ...row, bucket });
  }
  return out.sort((a, b) => (b.searchVolume ?? 0) - (a.searchVolume ?? 0));
}

export function countGapBuckets(rows: GapRow[]): Record<GapBucket, number> {
  const counts: Record<GapBucket, number> = { missing: 0, untapped: 0, weak: 0, strong: 0, shared: 0 };
  for (const r of rows) counts[r.bucket] += 1;
  return counts;
}

// ----------------------------------------------------------------------------
// Link opportunities (backlinks page)
// ----------------------------------------------------------------------------

export interface LinkOpportunity {
  domain: string;
  rank: number;
  spamScore: number;
  /** Competitors this domain links to (and you don't). */
  linksTo: string[];
}

export function mergeLinkOpportunities(
  perCompetitor: Array<{ competitor: string; rows: Array<{ domain: string; rank: number; spamScore: number }> }>,
  exclude: string[]
): LinkOpportunity[] {
  const map = new Map<string, LinkOpportunity>();
  for (const { competitor, rows } of perCompetitor) {
    for (const r of rows) {
      const d = r.domain.toLowerCase().replace(/^www\./, '');
      if (!d || exclude.some((e) => domainMatches(d, e))) continue;
      const cur = map.get(d) ?? { domain: d, rank: r.rank, spamScore: r.spamScore, linksTo: [] };
      cur.rank = Math.max(cur.rank, r.rank);
      cur.spamScore = Math.max(cur.spamScore, r.spamScore);
      if (!cur.linksTo.includes(competitor)) cur.linksTo.push(competitor);
      map.set(d, cur);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.linksTo.length - a.linksTo.length || b.rank - a.rank
  );
}
