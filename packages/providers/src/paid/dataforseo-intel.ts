/**
 * DataForSEO Labs + Backlinks endpoints for the Competitors page and the advanced Backlinks
 * page (spec 15). Every response is validated with lenient Zod schemas (unknown fields pass
 * through, missing numbers become null/0) and normalised into small plain objects that are
 * safe to cache in `global_intel_cache` and send to the browser.
 *
 * These are Live endpoints (DataForSEO offers no queue for them): callers must only use them
 * for on-demand agency refreshes behind the budget-checked waterfall, never in scheduled jobs.
 */
import { z } from 'zod';
import { normalizeDomain } from '../normalize.js';
import { ProviderHttpError } from '../http.js';
import { callDataForSeo, resolveLocationCode } from './dataforseo.js';
import { INTEL_FIXTURES } from './fixtures/intel-fixtures.js';

// ----------------------------------------------------------------------------
// Shared schemas
// ----------------------------------------------------------------------------

const num = z.number().nullable().optional();
const str = z.string().nullable().optional();
const countMap = z.record(z.number().nullable()).nullable().optional();

const OrganicMetricsSchema = z
  .object({
    pos_1: num,
    pos_2_3: num,
    pos_4_10: num,
    pos_11_20: num,
    etv: num,
    count: num,
    estimated_paid_traffic_cost: num,
    is_new: num,
    is_up: num,
    is_down: num,
    is_lost: num,
  })
  .passthrough();

const MetricsSchema = z
  .object({ organic: OrganicMetricsSchema.nullable().optional() })
  .passthrough()
  .nullable()
  .optional();

export interface OrganicMetrics {
  /** Estimated monthly organic visits. */
  etv: number;
  /** Keywords the domain ranks for (top 100). */
  keywords: number;
  /** Estimated monthly value of that traffic in USD (what it would cost in ads). */
  trafficValueUsd: number;
  pos1: number;
  pos2to3: number;
  pos4to10: number;
  pos11to20: number;
  isNew: number;
  isUp: number;
  isDown: number;
  isLost: number;
}

function toOrganic(m: z.infer<typeof OrganicMetricsSchema> | null | undefined): OrganicMetrics | null {
  if (!m) return null;
  const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    etv: Math.round(n(m.etv)),
    keywords: n(m.count),
    trafficValueUsd: Math.round(n(m.estimated_paid_traffic_cost)),
    pos1: n(m.pos_1),
    pos2to3: n(m.pos_2_3),
    pos4to10: n(m.pos_4_10),
    pos11to20: n(m.pos_11_20),
    isNew: n(m.is_new),
    isUp: n(m.is_up),
    isDown: n(m.is_down),
    isLost: n(m.is_lost),
  };
}

const n0 = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const nN = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

interface LocaleParams {
  country?: string;
  language?: string;
}

function locale(p: LocaleParams) {
  return {
    location_code: resolveLocationCode((p.country ?? 'US').toUpperCase()),
    language_code: (p.language ?? 'en').toLowerCase(),
  };
}

export interface IntelCallResult<T> {
  isSandbox: boolean;
  costUsd: number;
  data: T;
}

/** Plain-words message for DataForSEO account problems (never includes credentials). */
export function describeDataForSeoError(err: unknown): string | null {
  const text =
    err instanceof ProviderHttpError
      ? err.bodyText
      : err instanceof Error
        ? err.message
        : String(err);
  if (/40104|verify your account/i.test(text)) {
    return 'The DataForSEO account is not verified yet. Verify it in the DataForSEO dashboard (app.dataforseo.com), then try again.';
  }
  if (/40200|40210|insufficient|balance|payment required/i.test(text)) {
    return 'The DataForSEO balance is too low for this request. Add funds in the DataForSEO dashboard, then try again.';
  }
  if (/40100|40101|not authorized|unauthori[sz]ed/i.test(text)) {
    return 'DataForSEO rejected the login. Check the DataForSEO login and password in the server settings.';
  }
  return null;
}

// ----------------------------------------------------------------------------
// Labs: competitors_domain
// ----------------------------------------------------------------------------

const CompetitorsDomainSchema = z
  .object({
    total_count: num,
    items: z
      .array(
        z
          .object({
            domain: z.string(),
            avg_position: num,
            intersections: num,
            full_domain_metrics: MetricsSchema,
            metrics: MetricsSchema,
          })
          .passthrough()
      )
      .nullable()
      .default([]),
  })
  .passthrough();

export interface CompetitorSuggestion {
  domain: string;
  /** Keywords both domains rank for. */
  sharedKeywords: number;
  avgPosition: number | null;
  organic: OrganicMetrics | null;
}

export async function fetchLabsCompetitors(
  params: LocaleParams & { domain: string; limit?: number; excludeDomains?: string[] }
): Promise<IntelCallResult<CompetitorSuggestion[]>> {
  const target = normalizeDomain(params.domain);
  const res = await callDataForSeo({
    path: '/v3/dataforseo_labs/google/competitors_domain/live',
    method: 'POST',
    body: [
      {
        target,
        ...locale(params),
        limit: Math.min(100, Math.max(1, params.limit ?? 20)),
        exclude_top_domains: true,
        item_types: ['organic'],
        ...(params.excludeDomains?.length
          ? { exclude_domains: params.excludeDomains.slice(0, 1000).map(normalizeDomain) }
          : {}),
      },
    ],
    resultSchema: CompetitorsDomainSchema,
    mockFixture: INTEL_FIXTURES.competitorsDomain,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: items
      .map((it) => ({
        domain: normalizeDomain(it.domain),
        sharedKeywords: n0(it.intersections),
        avgPosition: nN(it.avg_position),
        organic: toOrganic(it.full_domain_metrics?.organic ?? it.metrics?.organic),
      }))
      .filter((it) => it.domain && it.domain !== target),
  };
}

// ----------------------------------------------------------------------------
// Labs: domain_rank_overview
// ----------------------------------------------------------------------------

const DomainRankOverviewSchema = z
  .object({
    items: z
      .array(z.object({ metrics: MetricsSchema }).passthrough())
      .nullable()
      .default([]),
  })
  .passthrough();

export async function fetchDomainRankOverview(
  params: LocaleParams & { domain: string }
): Promise<IntelCallResult<OrganicMetrics | null>> {
  const res = await callDataForSeo({
    path: '/v3/dataforseo_labs/google/domain_rank_overview/live',
    method: 'POST',
    body: [{ target: normalizeDomain(params.domain), ...locale(params) }],
    resultSchema: DomainRankOverviewSchema,
    mockFixture: INTEL_FIXTURES.domainRankOverview,
  });
  const first = res.tasks[0]?.result[0]?.items?.[0];
  return { isSandbox: res.isSandbox, costUsd: res.costUsd, data: toOrganic(first?.metrics?.organic) };
}

// ----------------------------------------------------------------------------
// Labs: historical_rank_overview (10x price — on demand only)
// ----------------------------------------------------------------------------

const HistoricalRankSchema = z
  .object({
    items: z
      .array(
        z
          .object({ year: z.number().int(), month: z.number().int(), metrics: MetricsSchema })
          .passthrough()
      )
      .nullable()
      .default([]),
  })
  .passthrough();

export interface MonthlyOrganicPoint {
  /** yyyy-mm */
  month: string;
  etv: number;
  keywords: number;
  top3: number;
  top10: number;
}

export async function fetchHistoricalRankOverview(
  params: LocaleParams & { domain: string; dateFrom: string }
): Promise<IntelCallResult<MonthlyOrganicPoint[]>> {
  const res = await callDataForSeo({
    path: '/v3/dataforseo_labs/google/historical_rank_overview/live',
    method: 'POST',
    body: [{ target: normalizeDomain(params.domain), ...locale(params), date_from: params.dateFrom }],
    resultSchema: HistoricalRankSchema,
    mockFixture: INTEL_FIXTURES.historicalRankOverview,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  const points = items
    .map((it) => {
      const o = toOrganic(it.metrics?.organic);
      return {
        month: `${it.year}-${String(it.month).padStart(2, '0')}`,
        etv: o?.etv ?? 0,
        keywords: o?.keywords ?? 0,
        top3: (o?.pos1 ?? 0) + (o?.pos2to3 ?? 0),
        top10: (o?.pos1 ?? 0) + (o?.pos2to3 ?? 0) + (o?.pos4to10 ?? 0),
      };
    })
    .sort((a, b) => a.month.localeCompare(b.month));
  return { isSandbox: res.isSandbox, costUsd: res.costUsd, data: points };
}

// ----------------------------------------------------------------------------
// Labs: relevant_pages (top pages)
// ----------------------------------------------------------------------------

const RelevantPagesSchema = z
  .object({
    items: z
      .array(z.object({ page_address: z.string(), metrics: MetricsSchema }).passthrough())
      .nullable()
      .default([]),
  })
  .passthrough();

export interface TopPage {
  url: string;
  etv: number;
  keywords: number;
  top3: number;
  trafficValueUsd: number;
}

export async function fetchRelevantPages(
  params: LocaleParams & { domain: string; limit?: number }
): Promise<IntelCallResult<TopPage[]>> {
  const res = await callDataForSeo({
    path: '/v3/dataforseo_labs/google/relevant_pages/live',
    method: 'POST',
    body: [
      {
        target: normalizeDomain(params.domain),
        ...locale(params),
        item_types: ['organic'],
        order_by: ['metrics.organic.etv,desc'],
        limit: Math.min(100, Math.max(1, params.limit ?? 50)),
      },
    ],
    resultSchema: RelevantPagesSchema,
    mockFixture: INTEL_FIXTURES.relevantPages,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: items.map((it) => {
      const o = toOrganic(it.metrics?.organic);
      return {
        url: it.page_address,
        etv: o?.etv ?? 0,
        keywords: o?.keywords ?? 0,
        top3: (o?.pos1 ?? 0) + (o?.pos2to3 ?? 0),
        trafficValueUsd: o?.trafficValueUsd ?? 0,
      };
    }),
  };
}

// ----------------------------------------------------------------------------
// Labs: domain_intersection (keyword gap building block)
// ----------------------------------------------------------------------------

const SerpElementSchema = z
  .object({ rank_group: num, rank_absolute: num, url: str, etv: num })
  .passthrough()
  .nullable()
  .optional();

const KeywordIntersectionSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            keyword_data: z
              .object({
                keyword: z.string(),
                keyword_info: z.object({ search_volume: num, cpc: num }).passthrough().nullable().optional(),
                keyword_properties: z.object({ keyword_difficulty: num }).passthrough().nullable().optional(),
                search_intent_info: z.object({ main_intent: str }).passthrough().nullable().optional(),
              })
              .passthrough(),
            first_domain_serp_element: SerpElementSchema,
            second_domain_serp_element: SerpElementSchema,
          })
          .passthrough()
      )
      .nullable()
      .default([]),
  })
  .passthrough();

export interface KeywordPairRow {
  keyword: string;
  searchVolume: number | null;
  cpcUsd: number | null;
  keywordDifficulty: number | null;
  intent: string | null;
  firstPosition: number | null;
  firstUrl: string | null;
  secondPosition: number | null;
  secondUrl: string | null;
}

/**
 * intersections=true  → keywords both domains rank for (both positions).
 * intersections=false → keywords target1 ranks for and target2 does not.
 */
export async function fetchKeywordIntersection(
  params: LocaleParams & { target1: string; target2: string; intersections: boolean; limit?: number }
): Promise<IntelCallResult<KeywordPairRow[]>> {
  const res = await callDataForSeo({
    path: '/v3/dataforseo_labs/google/domain_intersection/live',
    method: 'POST',
    body: [
      {
        target1: normalizeDomain(params.target1),
        target2: normalizeDomain(params.target2),
        ...locale(params),
        intersections: params.intersections,
        item_types: ['organic'],
        order_by: ['keyword_data.keyword_info.search_volume,desc'],
        limit: Math.min(1000, Math.max(1, params.limit ?? 100)),
      },
    ],
    resultSchema: KeywordIntersectionSchema,
    mockFixture: params.intersections
      ? INTEL_FIXTURES.keywordIntersectionShared
      : INTEL_FIXTURES.keywordIntersectionMissing,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: items.map((it) => ({
      keyword: it.keyword_data.keyword,
      searchVolume: nN(it.keyword_data.keyword_info?.search_volume),
      cpcUsd: nN(it.keyword_data.keyword_info?.cpc),
      keywordDifficulty: nN(it.keyword_data.keyword_properties?.keyword_difficulty),
      intent: it.keyword_data.search_intent_info?.main_intent ?? null,
      firstPosition: nN(it.first_domain_serp_element?.rank_group ?? it.first_domain_serp_element?.rank_absolute),
      firstUrl: it.first_domain_serp_element?.url ?? null,
      secondPosition: params.intersections
        ? nN(it.second_domain_serp_element?.rank_group ?? it.second_domain_serp_element?.rank_absolute)
        : null,
      secondUrl: params.intersections ? (it.second_domain_serp_element?.url ?? null) : null,
    })),
  };
}

// ----------------------------------------------------------------------------
// Backlinks: shared row schema
// ----------------------------------------------------------------------------

const BacklinkAggregateFields = {
  rank: num,
  backlinks: num,
  first_seen: str,
  lost_date: str,
  backlinks_spam_score: num,
  broken_backlinks: num,
  broken_pages: num,
  referring_domains: num,
  referring_domains_nofollow: num,
  referring_main_domains: num,
  referring_ips: num,
  referring_subnets: num,
  referring_pages: num,
  referring_pages_nofollow: num,
};

const BacklinkSummarySchema = z
  .object({
    target: str,
    ...BacklinkAggregateFields,
    crawled_pages: num,
    info: z.object({ target_spam_score: num }).passthrough().nullable().optional(),
    referring_links_tld: countMap,
    referring_links_types: countMap,
    referring_links_attributes: countMap,
    referring_links_countries: countMap,
    referring_links_platform_types: countMap,
  })
  .passthrough();

export interface BacklinkSummary {
  domain: string;
  /** DataForSEO domain rank on a 0–100 scale. */
  rank: number;
  backlinks: number;
  referringDomains: number;
  referringDomainsNofollow: number;
  referringMainDomains: number;
  referringIps: number;
  referringSubnets: number;
  referringPages: number;
  brokenBacklinks: number;
  brokenPages: number;
  /** 0–100, higher = spammier link profile. */
  spamScore: number;
  firstSeen: string | null;
  /** Share of referring domains that pass at least one dofollow link, 0–100. */
  dofollowShare: number;
  topCountries: Array<{ key: string; count: number }>;
  topTlds: Array<{ key: string; count: number }>;
  linkTypes: Array<{ key: string; count: number }>;
  platformTypes: Array<{ key: string; count: number }>;
}

function topEntries(map: Record<string, number | null> | null | undefined, max = 8) {
  if (!map) return [];
  return Object.entries(map)
    .map(([key, count]) => ({ key: key || '(none)', count: n0(count) }))
    .filter((e) => e.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, max);
}

function dofollowShare(total: number | null | undefined, nofollow: number | null | undefined): number {
  const t = n0(total);
  if (t <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((t - n0(nofollow)) / t) * 100)));
}

export async function fetchBacklinkSummary(domain: string): Promise<IntelCallResult<BacklinkSummary>> {
  const target = normalizeDomain(domain);
  const res = await callDataForSeo({
    path: '/v3/backlinks/summary/live',
    method: 'POST',
    body: [{ target, rank_scale: 'one_hundred', internal_list_limit: 10 }],
    resultSchema: BacklinkSummarySchema,
    mockFixture: INTEL_FIXTURES.backlinkSummary,
  });
  const r = res.tasks[0]?.result[0];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: {
      domain: target,
      rank: n0(r?.rank),
      backlinks: n0(r?.backlinks),
      referringDomains: n0(r?.referring_domains),
      referringDomainsNofollow: n0(r?.referring_domains_nofollow),
      referringMainDomains: n0(r?.referring_main_domains),
      referringIps: n0(r?.referring_ips),
      referringSubnets: n0(r?.referring_subnets),
      referringPages: n0(r?.referring_pages),
      brokenBacklinks: n0(r?.broken_backlinks),
      brokenPages: n0(r?.broken_pages),
      spamScore: n0(r?.backlinks_spam_score ?? r?.info?.target_spam_score),
      firstSeen: r?.first_seen ?? null,
      dofollowShare: dofollowShare(r?.referring_domains, r?.referring_domains_nofollow),
      topCountries: topEntries(r?.referring_links_countries),
      topTlds: topEntries(r?.referring_links_tld),
      linkTypes: topEntries(r?.referring_links_types),
      platformTypes: topEntries(r?.referring_links_platform_types),
    },
  };
}

// ----------------------------------------------------------------------------
// Backlinks: history
// ----------------------------------------------------------------------------

const BacklinkHistorySchema = z
  .object({
    items: z
      .array(
        z
          .object({
            date: z.string(),
            rank: num,
            backlinks: num,
            new_backlinks: num,
            lost_backlinks: num,
            new_referring_domains: num,
            lost_referring_domains: num,
            referring_domains: num,
          })
          .passthrough()
      )
      .nullable()
      .default([]),
  })
  .passthrough();

export interface BacklinkHistoryPoint {
  /** yyyy-mm */
  month: string;
  rank: number;
  backlinks: number;
  referringDomains: number;
  newReferringDomains: number;
  lostReferringDomains: number;
  newBacklinks: number;
  lostBacklinks: number;
}

export async function fetchBacklinkHistory(
  domain: string,
  dateFrom: string
): Promise<IntelCallResult<BacklinkHistoryPoint[]>> {
  const res = await callDataForSeo({
    path: '/v3/backlinks/history/live',
    method: 'POST',
    body: [{ target: normalizeDomain(domain), date_from: dateFrom, rank_scale: 'one_hundred' }],
    resultSchema: BacklinkHistorySchema,
    mockFixture: INTEL_FIXTURES.backlinkHistory,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: items
      .map((it) => ({
        month: it.date.slice(0, 7),
        rank: n0(it.rank),
        backlinks: n0(it.backlinks),
        referringDomains: n0(it.referring_domains),
        newReferringDomains: n0(it.new_referring_domains),
        lostReferringDomains: n0(it.lost_referring_domains),
        newBacklinks: n0(it.new_backlinks),
        lostBacklinks: n0(it.lost_backlinks),
      }))
      .sort((a, b) => a.month.localeCompare(b.month)),
  };
}

// ----------------------------------------------------------------------------
// Backlinks: referring_domains (live or lost)
// ----------------------------------------------------------------------------

const ReferringDomainsSchema = z
  .object({
    total_count: num,
    items: z
      .array(z.object({ domain: z.string(), ...BacklinkAggregateFields }).passthrough())
      .nullable()
      .default([]),
  })
  .passthrough();

export interface ReferringDomainRow {
  domain: string;
  rank: number;
  backlinks: number;
  firstSeen: string | null;
  lostDate: string | null;
  spamScore: number;
  /** True when at least one link from this domain is dofollow. */
  dofollow: boolean;
}

export async function fetchReferringDomains(params: {
  domain: string;
  status: 'live' | 'lost';
  limit?: number;
}): Promise<IntelCallResult<{ total: number; rows: ReferringDomainRow[] }>> {
  const res = await callDataForSeo({
    path: '/v3/backlinks/referring_domains/live',
    method: 'POST',
    body: [
      {
        target: normalizeDomain(params.domain),
        backlinks_status_type: params.status,
        order_by: params.status === 'lost' ? ['lost_date,desc'] : ['rank,desc'],
        limit: Math.min(1000, Math.max(1, params.limit ?? 100)),
        rank_scale: 'one_hundred',
      },
    ],
    resultSchema: ReferringDomainsSchema,
    mockFixture:
      params.status === 'lost' ? INTEL_FIXTURES.referringDomainsLost : INTEL_FIXTURES.referringDomains,
  });
  const r = res.tasks[0]?.result[0];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: {
      total: n0(r?.total_count),
      rows: (r?.items ?? []).map((it) => ({
        domain: normalizeDomain(it.domain),
        rank: n0(it.rank),
        backlinks: n0(it.backlinks),
        firstSeen: it.first_seen ?? null,
        lostDate: it.lost_date ?? null,
        spamScore: n0(it.backlinks_spam_score),
        dofollow: n0(it.referring_pages) > n0(it.referring_pages_nofollow),
      })),
    },
  };
}

// ----------------------------------------------------------------------------
// Backlinks: newest backlinks (one per domain)
// ----------------------------------------------------------------------------

const BacklinkRowsSchema = z
  .object({
    total_count: num,
    items: z
      .array(
        z
          .object({
            domain_from: str,
            url_from: str,
            url_to: str,
            anchor: str,
            dofollow: z.boolean().nullable().optional(),
            domain_from_rank: num,
            page_from_rank: num,
            first_seen: str,
            last_seen: str,
            is_new: z.boolean().nullable().optional(),
            is_lost: z.boolean().nullable().optional(),
            item_type: str,
            backlink_spam_score: num,
          })
          .passthrough()
      )
      .nullable()
      .default([]),
  })
  .passthrough();

export interface BacklinkRow {
  domainFrom: string;
  urlFrom: string;
  urlTo: string;
  anchor: string;
  dofollow: boolean;
  domainFromRank: number;
  firstSeen: string | null;
  /** anchor, image, redirect, canonical… */
  linkType: string;
  spamScore: number;
}

export async function fetchNewBacklinks(params: {
  domain: string;
  limit?: number;
}): Promise<IntelCallResult<BacklinkRow[]>> {
  const res = await callDataForSeo({
    path: '/v3/backlinks/backlinks/live',
    method: 'POST',
    body: [
      {
        target: normalizeDomain(params.domain),
        mode: 'one_per_domain',
        order_by: ['first_seen,desc'],
        limit: Math.min(1000, Math.max(1, params.limit ?? 100)),
        rank_scale: 'one_hundred',
      },
    ],
    resultSchema: BacklinkRowsSchema,
    mockFixture: INTEL_FIXTURES.newBacklinks,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: items.map((it) => ({
      domainFrom: normalizeDomain(it.domain_from ?? it.url_from ?? ''),
      urlFrom: it.url_from ?? '',
      urlTo: it.url_to ?? '',
      anchor: (it.anchor ?? '').trim(),
      dofollow: Boolean(it.dofollow),
      domainFromRank: n0(it.domain_from_rank),
      firstSeen: it.first_seen ?? null,
      linkType: it.item_type ?? 'anchor',
      spamScore: n0(it.backlink_spam_score),
    })),
  };
}

// ----------------------------------------------------------------------------
// Backlinks: anchors and top linked pages
// ----------------------------------------------------------------------------

const AnchorsSchema = z
  .object({
    items: z
      .array(z.object({ anchor: str, ...BacklinkAggregateFields }).passthrough())
      .nullable()
      .default([]),
  })
  .passthrough();

export interface AnchorRow {
  anchor: string;
  backlinks: number;
  referringDomains: number;
  dofollowShare: number;
  firstSeen: string | null;
}

export async function fetchAnchors(params: {
  domain: string;
  limit?: number;
}): Promise<IntelCallResult<AnchorRow[]>> {
  const res = await callDataForSeo({
    path: '/v3/backlinks/anchors/live',
    method: 'POST',
    body: [
      {
        target: normalizeDomain(params.domain),
        order_by: ['referring_domains,desc'],
        limit: Math.min(1000, Math.max(1, params.limit ?? 50)),
        rank_scale: 'one_hundred',
      },
    ],
    resultSchema: AnchorsSchema,
    mockFixture: INTEL_FIXTURES.anchors,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: items.map((it) => ({
      anchor: (it.anchor ?? '').trim(),
      backlinks: n0(it.backlinks),
      referringDomains: n0(it.referring_domains),
      dofollowShare: dofollowShare(it.referring_domains, it.referring_domains_nofollow),
      firstSeen: it.first_seen ?? null,
    })),
  };
}

const DomainPagesSchema = z
  .object({
    items: z
      .array(z.object({ url: z.string(), ...BacklinkAggregateFields }).passthrough())
      .nullable()
      .default([]),
  })
  .passthrough();

export interface LinkedPageRow {
  url: string;
  backlinks: number;
  referringDomains: number;
  rank: number;
  brokenBacklinks: number;
}

export async function fetchTopLinkedPages(params: {
  domain: string;
  limit?: number;
}): Promise<IntelCallResult<LinkedPageRow[]>> {
  const res = await callDataForSeo({
    path: '/v3/backlinks/domain_pages_summary/live',
    method: 'POST',
    body: [
      {
        target: normalizeDomain(params.domain),
        order_by: ['referring_domains,desc'],
        limit: Math.min(1000, Math.max(1, params.limit ?? 50)),
        rank_scale: 'one_hundred',
      },
    ],
    resultSchema: DomainPagesSchema,
    mockFixture: INTEL_FIXTURES.topLinkedPages,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  return {
    isSandbox: res.isSandbox,
    costUsd: res.costUsd,
    data: items.map((it) => ({
      url: it.url,
      backlinks: n0(it.backlinks),
      referringDomains: n0(it.referring_domains),
      rank: n0(it.rank),
      brokenBacklinks: n0(it.broken_backlinks),
    })),
  };
}

// ----------------------------------------------------------------------------
// Backlinks: domains linking to a competitor but not to you
// ----------------------------------------------------------------------------

const IntersectionEntrySchema = z
  .object({ target: str, domain: str, ...BacklinkAggregateFields })
  .passthrough();

const BacklinkIntersectionSchema = z
  .object({
    total_count: num,
    items: z
      .array(
        z
          .object({
            domain_intersection: z.record(IntersectionEntrySchema).nullable().optional(),
            // Older/flat shape fallback.
            domain: str,
            rank: num,
            backlinks: num,
          })
          .passthrough()
      )
      .nullable()
      .default([]),
  })
  .passthrough();

export interface LinkingNotToYouRow {
  domain: string;
  rank: number;
  backlinks: number;
  spamScore: number;
}

/**
 * Referring domains of `competitor` that do not link to `exclude` (your domain).
 * One competitor per call so results can be merged into "links to N competitors".
 */
export async function fetchDomainsLinkingToCompetitorNotYou(params: {
  competitor: string;
  exclude: string;
  limit?: number;
}): Promise<IntelCallResult<LinkingNotToYouRow[]>> {
  const competitor = normalizeDomain(params.competitor);
  const res = await callDataForSeo({
    path: '/v3/backlinks/domain_intersection/live',
    method: 'POST',
    body: [
      {
        targets: { '1': competitor },
        exclude_targets: [normalizeDomain(params.exclude)],
        order_by: ['1.rank,desc'],
        limit: Math.min(1000, Math.max(1, params.limit ?? 100)),
        rank_scale: 'one_hundred',
      },
    ],
    resultSchema: BacklinkIntersectionSchema,
    mockFixture: INTEL_FIXTURES.backlinkIntersection,
  });
  const items = res.tasks[0]?.result[0]?.items ?? [];
  const rows: LinkingNotToYouRow[] = [];
  for (const it of items) {
    const entry = it.domain_intersection?.['1'];
    const rawName = entry ? (entry.domain ?? entry.target) : it.domain;
    const name = rawName ? normalizeDomain(rawName) : '';
    if (!name || name === competitor) continue;
    rows.push({
      domain: name,
      rank: n0(entry ? entry.rank : it.rank),
      backlinks: n0(entry ? entry.backlinks : it.backlinks),
      spamScore: n0(entry?.backlinks_spam_score),
    });
  }
  return { isSandbox: res.isSandbox, costUsd: res.costUsd, data: rows };
}
