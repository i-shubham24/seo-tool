/**
 * Cached, budget-checked DataForSEO intel lookups for the Competitors page and the advanced
 * Backlinks page (spec 15). Every request goes through `runWithWaterfall`:
 *   1. global_intel_cache (shared, $0)  →  2. (no free tier for these)  →  3. DataForSEO Live,
 * after the role guard (client roles refused) and the org's monthly budget check.
 *
 * `readIntelCache` lets pages render from cache only, with no provider call and no ledger row.
 */
import { and, gt, inArray, sql } from 'drizzle-orm';
import { getAdminDb, type Database } from '@seo/db';
import { globalIntelCache } from '@seo/db/schema';
import { estimateBacklinksCost, estimateLabsCost, resolveLedgerMicroUsd } from '../cost-estimates.js';
import { normalizeDomain, sha256Hex } from '../normalize.js';
import {
  fetchAnchors,
  fetchBacklinkHistory,
  fetchBacklinkSummary,
  fetchDomainRankOverview,
  fetchDomainsLinkingToCompetitorNotYou,
  fetchHistoricalRankOverview,
  fetchKeywordIntersection,
  fetchLabsCompetitors,
  fetchNewBacklinks,
  fetchReferringDomains,
  fetchRelevantPages,
  fetchTopLinkedPages,
  type AnchorRow,
  type BacklinkHistoryPoint,
  type BacklinkRow,
  type BacklinkSummary,
  type CompetitorSuggestion,
  type IntelCallResult,
  type KeywordPairRow,
  type LinkedPageRow,
  type LinkingNotToYouRow,
  type MonthlyOrganicPoint,
  type OrganicMetrics,
  type ReferringDomainRow,
  type TopPage,
} from '../paid/dataforseo-intel.js';
import { runWithWaterfall, type WaterfallResult } from '../waterfall.js';
import type { BaseLookupContext } from './seo-lookups.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Rows requested per call (drives both the request and the cost estimate). */
export const INTEL_ROWS = {
  competitors: 20,
  topPages: 50,
  keywordGap: 100,
  referringDomains: 100,
  newBacklinks: 100,
  anchors: 50,
  linkedPages: 50,
  linkGap: 100,
  historyMonths: 12,
} as const;

export type IntelRequest =
  | { kind: 'labs_competitors'; domain: string }
  | { kind: 'labs_overview'; domain: string }
  | { kind: 'labs_history'; domain: string }
  | { kind: 'labs_top_pages'; domain: string }
  | { kind: 'labs_kw_shared'; client: string; competitor: string }
  | { kind: 'labs_kw_missing'; client: string; competitor: string }
  | { kind: 'bl_summary'; domain: string }
  | { kind: 'bl_history'; domain: string }
  | { kind: 'bl_ref_live'; domain: string }
  | { kind: 'bl_ref_lost'; domain: string }
  | { kind: 'bl_new'; domain: string }
  | { kind: 'bl_anchors'; domain: string }
  | { kind: 'bl_pages'; domain: string }
  | { kind: 'bl_gap'; client: string; competitor: string };

export interface IntelDataMap {
  labs_competitors: CompetitorSuggestion[];
  labs_overview: OrganicMetrics | null;
  labs_history: MonthlyOrganicPoint[];
  labs_top_pages: TopPage[];
  labs_kw_shared: KeywordPairRow[];
  labs_kw_missing: KeywordPairRow[];
  bl_summary: BacklinkSummary;
  bl_history: BacklinkHistoryPoint[];
  bl_ref_live: { total: number; rows: ReferringDomainRow[] };
  bl_ref_lost: { total: number; rows: ReferringDomainRow[] };
  bl_new: BacklinkRow[];
  bl_anchors: AnchorRow[];
  bl_pages: LinkedPageRow[];
  bl_gap: LinkingNotToYouRow[];
}

export type IntelKind = IntelRequest['kind'];

interface IntelLocale {
  country: string;
  language: string;
}

function isBacklinksKind(kind: IntelKind): boolean {
  return kind.startsWith('bl_');
}

/** Stable cache identity. Backlinks data is location-independent, so it ignores the locale. */
export function intelKey(req: IntelRequest, loc: IntelLocale): { hash: string; target: string; country: string; language: string } {
  const target =
    'domain' in req
      ? normalizeDomain(req.domain)
      : `${normalizeDomain(req.client)}|${normalizeDomain(req.competitor)}`;
  const country = isBacklinksKind(req.kind) ? 'XX' : loc.country.toUpperCase();
  const language = isBacklinksKind(req.kind) ? '-' : loc.language.toLowerCase();
  return { hash: sha256Hex(['intel', req.kind, target, country, language]), target, country, language };
}

export function estimateIntelCostMicroUsd(kind: IntelKind): number {
  switch (kind) {
    case 'labs_competitors':
      return estimateLabsCost(INTEL_ROWS.competitors);
    case 'labs_overview':
      return estimateLabsCost(1);
    case 'labs_history':
      return estimateLabsCost(INTEL_ROWS.historyMonths, true);
    case 'labs_top_pages':
      return estimateLabsCost(INTEL_ROWS.topPages);
    case 'labs_kw_shared':
    case 'labs_kw_missing':
      return estimateLabsCost(INTEL_ROWS.keywordGap);
    case 'bl_summary':
      return estimateBacklinksCost(1);
    case 'bl_history':
      return estimateBacklinksCost(INTEL_ROWS.historyMonths);
    case 'bl_ref_live':
    case 'bl_ref_lost':
      return estimateBacklinksCost(INTEL_ROWS.referringDomains);
    case 'bl_new':
      return estimateBacklinksCost(INTEL_ROWS.newBacklinks);
    case 'bl_anchors':
      return estimateBacklinksCost(INTEL_ROWS.anchors);
    case 'bl_pages':
      return estimateBacklinksCost(INTEL_ROWS.linkedPages);
    case 'bl_gap':
      return estimateBacklinksCost(INTEL_ROWS.linkGap);
  }
}

function ttlMs(kind: IntelKind): number {
  // Link lists move faster than Labs ranking estimates.
  return isBacklinksKind(kind) ? 14 * DAY_MS : 30 * DAY_MS;
}

const ENDPOINTS: Record<IntelKind, string> = {
  labs_competitors: '/v3/dataforseo_labs/google/competitors_domain/live',
  labs_overview: '/v3/dataforseo_labs/google/domain_rank_overview/live',
  labs_history: '/v3/dataforseo_labs/google/historical_rank_overview/live',
  labs_top_pages: '/v3/dataforseo_labs/google/relevant_pages/live',
  labs_kw_shared: '/v3/dataforseo_labs/google/domain_intersection/live',
  labs_kw_missing: '/v3/dataforseo_labs/google/domain_intersection/live',
  bl_summary: '/v3/backlinks/summary/live',
  bl_history: '/v3/backlinks/history/live',
  bl_ref_live: '/v3/backlinks/referring_domains/live',
  bl_ref_lost: '/v3/backlinks/referring_domains/live',
  bl_new: '/v3/backlinks/backlinks/live',
  bl_anchors: '/v3/backlinks/anchors/live',
  bl_pages: '/v3/backlinks/domain_pages_summary/live',
  bl_gap: '/v3/backlinks/domain_intersection/live',
};

function monthsAgoIso(months: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

async function runProvider(req: IntelRequest, loc: IntelLocale): Promise<IntelCallResult<unknown>> {
  const l = { country: loc.country, language: loc.language };
  switch (req.kind) {
    case 'labs_competitors':
      return fetchLabsCompetitors({ ...l, domain: req.domain, limit: INTEL_ROWS.competitors });
    case 'labs_overview':
      return fetchDomainRankOverview({ ...l, domain: req.domain });
    case 'labs_history': {
      // historical_rank_overview has data from 2020-10 onwards.
      const from = monthsAgoIso(INTEL_ROWS.historyMonths);
      return fetchHistoricalRankOverview({ ...l, domain: req.domain, dateFrom: from < '2020-10-01' ? '2020-10-01' : from });
    }
    case 'labs_top_pages':
      return fetchRelevantPages({ ...l, domain: req.domain, limit: INTEL_ROWS.topPages });
    case 'labs_kw_shared':
      return fetchKeywordIntersection({ ...l, target1: req.client, target2: req.competitor, intersections: true, limit: INTEL_ROWS.keywordGap });
    case 'labs_kw_missing':
      return fetchKeywordIntersection({ ...l, target1: req.competitor, target2: req.client, intersections: false, limit: INTEL_ROWS.keywordGap });
    case 'bl_summary':
      return fetchBacklinkSummary(req.domain);
    case 'bl_history':
      return fetchBacklinkHistory(req.domain, monthsAgoIso(INTEL_ROWS.historyMonths));
    case 'bl_ref_live':
      return fetchReferringDomains({ domain: req.domain, status: 'live', limit: INTEL_ROWS.referringDomains });
    case 'bl_ref_lost':
      return fetchReferringDomains({ domain: req.domain, status: 'lost', limit: INTEL_ROWS.referringDomains });
    case 'bl_new':
      return fetchNewBacklinks({ domain: req.domain, limit: INTEL_ROWS.newBacklinks });
    case 'bl_anchors':
      return fetchAnchors({ domain: req.domain, limit: INTEL_ROWS.anchors });
    case 'bl_pages':
      return fetchTopLinkedPages({ domain: req.domain, limit: INTEL_ROWS.linkedPages });
    case 'bl_gap':
      return fetchDomainsLinkingToCompetitorNotYou({ competitor: req.competitor, exclude: req.client, limit: INTEL_ROWS.linkGap });
  }
}

/** One cached, budget-checked intel lookup. */
export async function lookupIntel<K extends IntelKind>(
  ctx: BaseLookupContext & IntelLocale & { request: Extract<IntelRequest, { kind: K }> }
): Promise<WaterfallResult<IntelDataMap[K]>> {
  const req = ctx.request as IntelRequest;
  const key = intelKey(req, ctx);
  const estimate = estimateIntelCostMicroUsd(req.kind);

  return runWithWaterfall<IntelDataMap[K]>({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: ENDPOINTS[req.kind],
    estimatedCostMicroUsd: estimate,
    readCache: async (db) => {
      const hit = (await readIntelCache(db, [key.hash])).get(key.hash);
      return hit ? { data: hit.data as IntelDataMap[K], fetchedAt: hit.fetchedAt, expiresAt: hit.expiresAt } : null;
    },
    writeCache: async (db, data) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + ttlMs(req.kind));
      await db
        .insert(globalIntelCache)
        .values({
          intelHash: key.hash,
          kind: req.kind,
          target: key.target,
          country: key.country,
          language: key.language,
          paramsJson: {},
          resultsJson: data as unknown as Record<string, unknown>,
          provider: 'dataforseo',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalIntelCache.intelHash,
          set: {
            resultsJson: sql`excluded.results_json`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier3: async () => {
      const res = await runProvider(req, ctx);
      return {
        provider: 'dataforseo',
        endpoint: ENDPOINTS[req.kind],
        queueMode: 'live',
        sandbox: res.isSandbox,
        actualCostMicroUsd: resolveLedgerMicroUsd({
          costUsd: res.costUsd,
          fallbackMicroUsd: estimate,
          isSandbox: res.isSandbox,
        }),
        data: res.data as IntelDataMap[K],
        metadata: { kind: req.kind, target: key.target },
      };
    },
  });
}

export interface IntelCacheHit {
  data: unknown;
  fetchedAt: Date;
  expiresAt: Date;
}

/**
 * Read several cache rows at once ($0, no ledger). Expired rows are ignored unless
 * `includeExpired` is set: pages pass it so data that was paid for stays on screen, with
 * its date, until someone refreshes it (docs/17). Lookups keep the default, so a stale
 * row is fetched again only when a user asks for it.
 */
export async function readIntelCache(
  db: Database | undefined,
  hashes: string[],
  opts: { includeExpired?: boolean } = {}
): Promise<Map<string, IntelCacheHit>> {
  const out = new Map<string, IntelCacheHit>();
  const unique = Array.from(new Set(hashes));
  if (unique.length === 0) return out;
  const rows = await (db ?? getAdminDb())
    .select({
      intelHash: globalIntelCache.intelHash,
      resultsJson: globalIntelCache.resultsJson,
      fetchedAt: globalIntelCache.fetchedAt,
      expiresAt: globalIntelCache.expiresAt,
    })
    .from(globalIntelCache)
    .where(
      opts.includeExpired
        ? inArray(globalIntelCache.intelHash, unique)
        : and(inArray(globalIntelCache.intelHash, unique), gt(globalIntelCache.expiresAt, new Date()))
    );
  for (const r of rows) {
    out.set(r.intelHash, { data: r.resultsJson, fetchedAt: r.fetchedAt, expiresAt: r.expiresAt });
  }
  return out;
}

/** Convenience: cached value for one request, or null. */
export function pickIntel<K extends IntelKind>(
  cache: Map<string, IntelCacheHit>,
  request: Extract<IntelRequest, { kind: K }>,
  loc: IntelLocale
): { data: IntelDataMap[K]; fetchedAt: Date } | null {
  const hit = cache.get(intelKey(request as IntelRequest, loc).hash);
  return hit ? { data: hit.data as IntelDataMap[K], fetchedAt: hit.fetchedAt } : null;
}
