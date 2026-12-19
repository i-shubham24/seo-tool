import { and, eq, gt, sql } from 'drizzle-orm';
import type { Database } from '@seo/db';
import {
  globalCompetitorGapCache,
  globalDomainCache,
  globalKeywordCache,
  globalPageScrapeCache,
  globalSerpCache,
} from '@seo/db/schema';
import {
  competitorGapHash,
  domainHash,
  keywordExpansionHash,
  keywordHash,
  pageScrapeHash,
  serpHash,
} from '../cache-keys.js';
import {
  PAID_COST_ESTIMATES_MICRO_USD,
  estimateDataForSeoSerpCost,
  resolveLedgerMicroUsd,
} from '../cost-estimates.js';
import {
  expandFreeKeywordIdeas,
  type FreeKeywordIdea,
} from '../free/keyword-suggest.js';
import {
  fetchCommonCrawlDomainFootprint,
  scanCompetitorBrokenOutboundLinks,
  type BrokenLinkProspect,
  type FreeBacklinkProfile,
} from '../free/commoncrawl.js';
import { normalizeDomain, normalizeKeyword } from '../normalize.js';
import {
  fetchBacklinkIntersection,
  fetchBacklinksSummary,
  fetchDomainIntersection,
  fetchKeywordSuggestions,
  fetchRankedKeywords,
  type BacklinkIntersectionItem,
  type CompetitorKeywordGapItem,
  type KeywordSuggestionItem,
} from '../paid/dataforseo.js';
import { searchSerper } from '../paid/serper.js';
import {
  crawlPagesWithCrawl4Ai,
  type NormalizedPageScrape,
} from '../sidecars/crawl4ai.js';
import {
  searchOpenSerpGoogle,
  type CircuitBreakerStore,
} from '../sidecars/openserp.js';
import {
  runWithWaterfall,
  type WaterfallCallerRole,
  type WaterfallResult,
} from '../waterfall.js';

const DAYS_30_MS = 30 * 24 * 60 * 60 * 1000;
const DAYS_14_MS = 14 * 24 * 60 * 60 * 1000;
const DAYS_7_MS = 7 * 24 * 60 * 60 * 1000;

export interface BaseLookupContext {
  db?: Database;
  organizationId: string;
  projectId?: string | null;
  userId?: string | null;
  callerRole: WaterfallCallerRole;
  forceRefresh?: boolean;
}

/**
 * Competitor Keyword or Backlink Gap via DataForSEO Labs / Backlinks (30d Zone B Cache).
 */
export async function lookupCompetitorGap(
  ctx: BaseLookupContext & {
    gapType: 'keyword_intersection' | 'backlink_intersection';
    domainA: string;
    domainB: string;
    country?: string;
    language?: string;
    limit?: number;
  }
): Promise<
  WaterfallResult<CompetitorKeywordGapItem[] | BacklinkIntersectionItem[]>
> {
  const country = (ctx.country ?? 'US').toUpperCase();
  const language = (ctx.language ?? 'en').toLowerCase();
  const limit = Math.min(100, Math.max(1, ctx.limit ?? 100));
  const domainA = normalizeDomain(ctx.domainA);
  const domainB = normalizeDomain(ctx.domainB);
  const hash = competitorGapHash(
    ctx.gapType,
    domainA,
    domainB,
    country,
    language,
    limit
  );

  const estCost =
    ctx.gapType === 'keyword_intersection'
      ? PAID_COST_ESTIMATES_MICRO_USD.dataforseo_labs_domain_intersection
      : PAID_COST_ESTIMATES_MICRO_USD.dataforseo_backlinks_intersection;

  return runWithWaterfall<
    CompetitorKeywordGapItem[] | BacklinkIntersectionItem[]
  >({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel:
      ctx.gapType === 'keyword_intersection'
        ? '/v3/dataforseo_labs/google/domain_intersection/live'
        : '/v3/backlinks/domain_intersection/live',
    estimatedCostMicroUsd: estCost,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalCompetitorGapCache)
        .where(
          and(
            eq(globalCompetitorGapCache.gapHash, hash),
            gt(globalCompetitorGapCache.expiresAt, new Date())
          )
        );
      if (!row) return null;
      return {
        data: row.resultsJson as
          | CompetitorKeywordGapItem[]
          | BacklinkIntersectionItem[],
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, items) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_30_MS);
      await db
        .insert(globalCompetitorGapCache)
        .values({
          gapHash: hash,
          gapType: ctx.gapType,
          domainA,
          domainB,
          country,
          language,
          rowLimit: limit,
          resultsJson: items,
          provider: 'dataforseo',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalCompetitorGapCache.gapHash,
          set: {
            resultsJson: sql`excluded.results_json`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier3: async () => {
      if (ctx.gapType === 'keyword_intersection') {
        const res = await fetchDomainIntersection({
          domainA,
          domainB,
          country,
          language,
          limit,
        });
        return {
          provider: 'dataforseo',
          endpoint: '/v3/dataforseo_labs/google/domain_intersection/live',
          queueMode: 'live',
          sandbox: res.isSandbox,
          actualCostMicroUsd: resolveLedgerMicroUsd({
            costUsd: res.costUsd,
            fallbackMicroUsd: estCost,
            isSandbox: res.isSandbox,
          }),
          data: res.items,
          metadata: { domainA, domainB, count: res.items.length },
        };
      }

      const res = await fetchBacklinkIntersection({
        domainA,
        domainB,
        limit,
      });
      return {
        provider: 'dataforseo',
        endpoint: '/v3/backlinks/domain_intersection/live',
        queueMode: 'live',
        sandbox: res.isSandbox,
        actualCostMicroUsd: resolveLedgerMicroUsd({
          costUsd: res.costUsd,
          fallbackMicroUsd: estCost,
          isSandbox: res.isSandbox,
        }),
        data: res.items,
        metadata: { domainA, domainB, count: res.items.length },
      };
    },
  });
}

/**
 * Ranked Keywords for a domain via DataForSEO Labs (30d Zone B global_domain_cache).
 * Preserves existing OpenPageRank fields via COALESCE.
 */
export async function lookupRankedKeywords(
  ctx: BaseLookupContext & {
    domain: string;
    country?: string;
    language?: string;
    limit?: number;
  }
): Promise<WaterfallResult<KeywordSuggestionItem[]>> {
  const domain = normalizeDomain(ctx.domain);
  const country = (ctx.country ?? 'US').toUpperCase();
  const language = (ctx.language ?? 'en').toLowerCase();
  const limit = Math.min(100, Math.max(1, ctx.limit ?? 100));
  const hash = domainHash(domain, country);
  const estCost = PAID_COST_ESTIMATES_MICRO_USD.dataforseo_labs_ranked_keywords;

  return runWithWaterfall<KeywordSuggestionItem[]>({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: '/v3/dataforseo_labs/google/ranked_keywords/live',
    estimatedCostMicroUsd: estCost,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalDomainCache)
        .where(
          and(
            eq(globalDomainCache.domainHash, hash),
            gt(globalDomainCache.expiresAt, new Date())
          )
        );
      if (
        !row ||
        !Array.isArray(row.topKeywordsJson) ||
        row.topKeywordsJson.length === 0
      ) {
        return null;
      }
      return {
        data: row.topKeywordsJson as KeywordSuggestionItem[],
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, items) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_30_MS);
      await db
        .insert(globalDomainCache)
        .values({
          domainHash: hash,
          normalizedDomain: domain,
          country,
          topKeywordsJson: items,
          provider: 'dataforseo',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalDomainCache.domainHash,
          set: {
            // OpenPageRank Preservation Rule: NEVER overwrite existing OPR fields with NULL
            openPageRank: sql`COALESCE(${globalDomainCache.openPageRank}, excluded.open_page_rank)`,
            oprRankInteger: sql`COALESCE(${globalDomainCache.oprRankInteger}, excluded.opr_rank_integer)`,
            oprHistoryJson: sql`CASE WHEN jsonb_array_length(${globalDomainCache.oprHistoryJson}) > 0 THEN ${globalDomainCache.oprHistoryJson} ELSE excluded.opr_history_json END`,
            topKeywordsJson: sql`excluded.top_keywords_json`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier3: async () => {
      const res = await fetchRankedKeywords({ domain, country, language, limit });
      return {
        provider: 'dataforseo',
        endpoint: '/v3/dataforseo_labs/google/ranked_keywords/live',
        queueMode: 'live',
        sandbox: res.isSandbox,
        actualCostMicroUsd: resolveLedgerMicroUsd({
          costUsd: res.costUsd,
          fallbackMicroUsd: estCost,
          isSandbox: res.isSandbox,
        }),
        data: res.items,
        metadata: { domain, count: res.items.length },
      };
    },
  });
}

/**
 * Backlinks Summary for a domain via DataForSEO Backlinks API (30d global_domain_cache).
 * Preserves existing OpenPageRank fields via COALESCE.
 */
export async function lookupBacklinksSummary(
  ctx: BaseLookupContext & { domain: string; country?: string }
): Promise<
  WaterfallResult<{ referringDomainsCount: number; backlinksCount: number }>
> {
  const domain = normalizeDomain(ctx.domain);
  const country = (ctx.country ?? 'US').toUpperCase();
  const hash = domainHash(domain, country);
  const estCost = PAID_COST_ESTIMATES_MICRO_USD.dataforseo_backlinks_summary;

  return runWithWaterfall<{
    referringDomainsCount: number;
    backlinksCount: number;
  }>({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: '/v3/backlinks/summary/live',
    estimatedCostMicroUsd: estCost,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalDomainCache)
        .where(
          and(
            eq(globalDomainCache.domainHash, hash),
            gt(globalDomainCache.expiresAt, new Date())
          )
        );
      if (!row || row.referringDomainsCount === null) return null;
      return {
        data: {
          referringDomainsCount: row.referringDomainsCount,
          backlinksCount:
            Number(
              (row.rawPayloadJson as { backlinks?: number })?.backlinks ?? 0
            ) || 0,
        },
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, summary) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_30_MS);
      await db
        .insert(globalDomainCache)
        .values({
          domainHash: hash,
          normalizedDomain: domain,
          country,
          referringDomainsCount: summary.referringDomainsCount,
          rawPayloadJson: { backlinks: summary.backlinksCount },
          provider: 'dataforseo',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalDomainCache.domainHash,
          set: {
            openPageRank: sql`COALESCE(${globalDomainCache.openPageRank}, excluded.open_page_rank)`,
            oprRankInteger: sql`COALESCE(${globalDomainCache.oprRankInteger}, excluded.opr_rank_integer)`,
            oprHistoryJson: sql`CASE WHEN jsonb_array_length(${globalDomainCache.oprHistoryJson}) > 0 THEN ${globalDomainCache.oprHistoryJson} ELSE excluded.opr_history_json END`,
            referringDomainsCount: sql`excluded.referring_domains_count`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier3: async () => {
      const res = await fetchBacklinksSummary(domain);
      return {
        provider: 'dataforseo',
        endpoint: '/v3/backlinks/summary/live',
        queueMode: 'live',
        sandbox: res.isSandbox,
        actualCostMicroUsd: resolveLedgerMicroUsd({
          costUsd: res.costUsd,
          fallbackMicroUsd: estCost,
          isSandbox: res.isSandbox,
        }),
        data: {
          referringDomainsCount: res.referringDomainsCount,
          backlinksCount: res.backlinksCount,
        },
        metadata: { domain },
      };
    },
  });
}

/**
 * Keyword Suggestions & Metrics lookup via DataForSEO Labs (30d global_keyword_cache).
 */
export async function lookupKeywordMetrics(
  ctx: BaseLookupContext & {
    keyword: string;
    country?: string;
    language?: string;
    limit?: number;
  }
): Promise<WaterfallResult<KeywordSuggestionItem[]>> {
  const kw = normalizeKeyword(ctx.keyword);
  const country = (ctx.country ?? 'US').toUpperCase();
  const language = (ctx.language ?? 'en').toLowerCase();
  const hash = keywordHash(kw, country, language);
  const estCost =
    PAID_COST_ESTIMATES_MICRO_USD.dataforseo_labs_keyword_suggestions;

  return runWithWaterfall<KeywordSuggestionItem[]>({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: '/v3/dataforseo_labs/google/keyword_suggestions/live',
    estimatedCostMicroUsd: estCost,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalKeywordCache)
        .where(
          and(
            eq(globalKeywordCache.keywordHash, hash),
            gt(globalKeywordCache.expiresAt, new Date())
          )
        );
      if (!row) return null;
      const storedItems = (
        row.rawPayloadJson as { items?: KeywordSuggestionItem[] }
      )?.items;
      return {
        data: storedItems ?? [
          {
            keyword: row.keyword,
            searchVolume: row.searchVolume,
            cpcMicroUsd: row.cpcMicroUsd,
            keywordDifficulty: row.keywordDifficulty,
            searchIntent: row.searchIntent,
          },
        ],
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, items) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_30_MS);
      const top = items[0];
      await db
        .insert(globalKeywordCache)
        .values({
          keywordHash: hash,
          keyword: kw,
          country,
          language,
          searchVolume: top?.searchVolume ?? null,
          cpcMicroUsd: top?.cpcMicroUsd ?? null,
          keywordDifficulty: top?.keywordDifficulty ?? null,
          searchIntent: top?.searchIntent ?? null,
          rawPayloadJson: { items },
          provider: 'dataforseo',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalKeywordCache.keywordHash,
          set: {
            searchVolume: sql`excluded.search_volume`,
            cpcMicroUsd: sql`excluded.cpc_micro_usd`,
            keywordDifficulty: sql`excluded.keyword_difficulty`,
            searchIntent: sql`excluded.search_intent`,
            rawPayloadJson: sql`excluded.raw_payload_json`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier3: async () => {
      const res = await fetchKeywordSuggestions({
        seedKeyword: kw,
        country,
        language,
        limit: ctx.limit ?? 100,
      });
      return {
        provider: 'dataforseo',
        endpoint: '/v3/dataforseo_labs/google/keyword_suggestions/live',
        queueMode: 'live',
        sandbox: res.isSandbox,
        actualCostMicroUsd: resolveLedgerMicroUsd({
          costUsd: res.costUsd,
          fallbackMicroUsd: estCost,
          isSandbox: res.isSandbox,
        }),
        data: res.items,
        metadata: { keyword: kw, count: res.items.length },
      };
    },
  });
}

/**
 * $0 Keyword Expansion & Discovery via Google Suggest fan-out + OpenSERP Related
 * cached 30 days in global_keyword_cache under an "expand:" SHA-256 hash.
 */
export async function discoverFreeKeywords(
  ctx: BaseLookupContext & {
    seedKeyword: string;
    country?: string;
    language?: string;
    includeAlphabet?: boolean;
    includeOpenSerpRelated?: boolean;
    maxResults?: number;
    circuitStore?: CircuitBreakerStore;
  }
): Promise<WaterfallResult<FreeKeywordIdea[]>> {
  const kw = normalizeKeyword(ctx.seedKeyword);
  const country = (ctx.country ?? 'US').toUpperCase();
  const language = (ctx.language ?? 'en').toLowerCase();
  const maxResults = Math.min(250, Math.max(10, ctx.maxResults ?? 100));
  const hash = keywordExpansionHash(kw, country, language, maxResults);

  return runWithWaterfall<FreeKeywordIdea[]>({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: '/free/google_suggest_expand',
    estimatedCostMicroUsd: 0,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalKeywordCache)
        .where(
          and(
            eq(globalKeywordCache.keywordHash, hash),
            gt(globalKeywordCache.expiresAt, new Date())
          )
        );
      if (!row) return null;
      const items = (
        row.rawPayloadJson as { items?: FreeKeywordIdea[] }
      )?.items;
      if (!Array.isArray(items) || items.length === 0) return null;
      return {
        data: items,
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, items) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_30_MS);
      await db
        .insert(globalKeywordCache)
        .values({
          keywordHash: hash,
          keyword: `expand:${kw}`,
          country,
          language,
          searchVolume: null,
          cpcMicroUsd: null,
          keywordDifficulty: null,
          searchIntent: items[0]?.intent ?? 'informational',
          rawPayloadJson: { kind: 'free_expansion', items },
          provider: 'google_suggest',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalKeywordCache.keywordHash,
          set: {
            searchIntent: sql`excluded.search_intent`,
            rawPayloadJson: sql`excluded.raw_payload_json`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier2: async () => {
      const items = await expandFreeKeywordIdeas({
        seedKeyword: kw,
        country,
        language,
        includeAlphabet: ctx.includeAlphabet ?? true,
        includeOpenSerpRelated: ctx.includeOpenSerpRelated ?? true,
        maxResults,
        circuitStore: ctx.circuitStore,
      });
      return {
        provider: 'google_suggest',
        endpoint: '/complete/search',
        data: items,
        metadata: { seedKeyword: kw, count: items.length },
      };
    },
  });
}

/**
 * $0 Common Crawl domain crawl footprint & resource page discovery
 * cached 30d in global_domain_cache while preserving OpenPageRank fields.
 */
export async function lookupFreeBacklinkProfile(
  ctx: BaseLookupContext & {
    domain: string;
    country?: string;
    limit?: number;
  }
): Promise<WaterfallResult<FreeBacklinkProfile>> {
  const domain = normalizeDomain(ctx.domain);
  const country = (ctx.country ?? 'US').toUpperCase();
  const hash = domainHash(domain, country);

  return runWithWaterfall<FreeBacklinkProfile>({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: '/commoncrawl/cdx',
    estimatedCostMicroUsd: 0,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalDomainCache)
        .where(
          and(
            eq(globalDomainCache.domainHash, hash),
            gt(globalDomainCache.expiresAt, new Date())
          )
        );
      if (!row) return null;
      const profile = (
        row.rawPayloadJson as { commonCrawlProfile?: FreeBacklinkProfile }
      )?.commonCrawlProfile;
      if (!profile) return null;
      return {
        data: profile,
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, profile) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_30_MS);
      await db
        .insert(globalDomainCache)
        .values({
          domainHash: hash,
          normalizedDomain: domain,
          country,
          rawPayloadJson: { commonCrawlProfile: profile },
          provider: 'commoncrawl',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalDomainCache.domainHash,
          set: {
            openPageRank: sql`COALESCE(${globalDomainCache.openPageRank}, excluded.open_page_rank)`,
            oprRankInteger: sql`COALESCE(${globalDomainCache.oprRankInteger}, excluded.opr_rank_integer)`,
            oprHistoryJson: sql`CASE WHEN jsonb_array_length(${globalDomainCache.oprHistoryJson}) > 0 THEN ${globalDomainCache.oprHistoryJson} ELSE excluded.opr_history_json END`,
            rawPayloadJson: sql`COALESCE(${globalDomainCache.rawPayloadJson}, '{}'::jsonb) || excluded.raw_payload_json`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier2: async () => {
      const profile = await fetchCommonCrawlDomainFootprint({
        domain,
        limit: ctx.limit ?? 80,
      });
      return {
        provider: 'commoncrawl',
        endpoint: '/commoncrawl/cdx',
        data: profile,
        metadata: { domain, count: profile.indexedUrlsSampleCount },
      };
    },
  });
}

/**
 * $0 Outbound Broken-Link Prospect Finder on competitor resource pages
 * cached 14d in global_competitor_gap_cache ('broken_link_prospects').
 */
export async function scanCompetitorBrokenLinks(
  ctx: BaseLookupContext & {
    clientDomain: string;
    competitorDomain: string;
    country?: string;
    language?: string;
    maxPages?: number;
  }
): Promise<WaterfallResult<BrokenLinkProspect[]>> {
  const clientDomain = normalizeDomain(ctx.clientDomain);
  const competitorDomain = normalizeDomain(ctx.competitorDomain);
  const country = (ctx.country ?? 'US').toUpperCase();
  const language = (ctx.language ?? 'en').toLowerCase();
  const hash = competitorGapHash(
    'broken_link_prospects',
    clientDomain,
    competitorDomain,
    country,
    language,
    ctx.maxPages ?? 5
  );

  return runWithWaterfall<BrokenLinkProspect[]>({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: '/free/broken-link-scan',
    estimatedCostMicroUsd: 0,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalCompetitorGapCache)
        .where(
          and(
            eq(globalCompetitorGapCache.gapHash, hash),
            gt(globalCompetitorGapCache.expiresAt, new Date())
          )
        );
      if (!row) return null;
      return {
        data: (row.resultsJson as BrokenLinkProspect[]) ?? [],
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, prospects) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_14_MS);
      await db
        .insert(globalCompetitorGapCache)
        .values({
          gapHash: hash,
          gapType: 'broken_link_prospects',
          domainA: clientDomain,
          domainB: competitorDomain,
          country,
          language,
          rowLimit: ctx.maxPages ?? 5,
          resultsJson: prospects,
          rawPayloadJson: { count: prospects.length },
          provider: 'broken_link_scanner',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalCompetitorGapCache.gapHash,
          set: {
            resultsJson: sql`excluded.results_json`,
            rawPayloadJson: sql`excluded.raw_payload_json`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier2: async () => {
      const prospects = await scanCompetitorBrokenOutboundLinks({
        competitorDomain,
        maxPages: ctx.maxPages ?? 5,
      });
      return {
        provider: 'broken_link_scanner',
        endpoint: '/free/broken-link-scan',
        data: prospects,
        metadata: { competitorDomain, brokenFound: prospects.length },
      };
    },
  });
}

/**
 * Interactive Single-SERP Discovery via Waterfall:
 * Tier 1: global_serp_cache (7d TTL) -> Tier 2: OpenSERP -> Tier 3: Serper.dev fallback.
 */
export async function lookupSerpWithWaterfall(
  ctx: BaseLookupContext & {
    query: string;
    country?: string;
    language?: string;
    device?: 'desktop' | 'mobile';
    depth?: 10 | 20;
    circuitStore?: CircuitBreakerStore;
  }
): Promise<
  WaterfallResult<Array<{ rank: number; url: string; title: string; description: string }>>
> {
  const country = (ctx.country ?? 'US').toUpperCase();
  const language = (ctx.language ?? 'en').toLowerCase();
  const device = ctx.device ?? 'desktop';
  const depth = ctx.depth ?? 20;
  const hash = serpHash(ctx.query, country, language, device, depth);

  return runWithWaterfall({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: 'serp/google/search',
    estimatedCostMicroUsd: PAID_COST_ESTIMATES_MICRO_USD.serper_search,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalSerpCache)
        .where(
          and(
            eq(globalSerpCache.serpHash, hash),
            gt(globalSerpCache.expiresAt, new Date())
          )
        );
      if (!row) return null;
      return {
        data: row.organicResultsJson as Array<{
          rank: number;
          url: string;
          title: string;
          description: string;
        }>,
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, results) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_7_MS);
      await db
        .insert(globalSerpCache)
        .values({
          serpHash: hash,
          query: normalizeKeyword(ctx.query),
          country,
          language,
          device,
          depth,
          organicResultsJson: results,
          provider: 'openserp',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalSerpCache.serpHash,
          set: {
            organicResultsJson: sql`excluded.organic_results_json`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier2: async () => {
      const results = await searchOpenSerpGoogle({
        query: ctx.query,
        depth,
        country,
        language,
        circuitStore: ctx.circuitStore,
      });
      return {
        provider: 'openserp',
        endpoint: '/google/search',
        data: results,
      };
    },
    runTier3: async () => {
      const items = await searchSerper({
        q: ctx.query,
        gl: country,
        hl: language,
        num: depth,
      });
      return {
        provider: 'serper',
        endpoint: 'https://google.serper.dev/search',
        queueMode: 'live',
        sandbox: false,
        actualCostMicroUsd: PAID_COST_ESTIMATES_MICRO_USD.serper_search,
        data: items.map((it) => ({
          rank: it.position,
          url: it.link,
          title: it.title,
          description: it.snippet,
        })),
      };
    },
  });
}

/**
 * Competitor Page Scrape via Waterfall (14d global_page_scrape_cache -> Crawl4AI).
 */
export async function scrapePageWithWaterfall(
  ctx: BaseLookupContext & { url: string }
): Promise<WaterfallResult<NormalizedPageScrape>> {
  const hash = pageScrapeHash(ctx.url);

  return runWithWaterfall<NormalizedPageScrape>({
    db: ctx.db,
    organizationId: ctx.organizationId,
    projectId: ctx.projectId,
    userId: ctx.userId,
    callerRole: ctx.callerRole,
    forceRefresh: ctx.forceRefresh,
    endpointLabel: '/crawl',
    estimatedCostMicroUsd: 0,
    readCache: async (db) => {
      const [row] = await db
        .select()
        .from(globalPageScrapeCache)
        .where(
          and(
            eq(globalPageScrapeCache.urlHash, hash),
            gt(globalPageScrapeCache.expiresAt, new Date())
          )
        );
      if (!row) return null;
      return {
        data: {
          url: row.url,
          title: row.title,
          metaDescription: row.metaDescription,
          h1Tags: (row.h1TagsJson as string[]) ?? [],
          headings:
            (row.headingsJson as Array<{ level: number; text: string }>) ?? [],
          schemaTypes: (row.schemaTypesJson as string[]) ?? [],
          wordCount: row.wordCount,
          cleanMarkdown: row.cleanMarkdown,
        },
        fetchedAt: row.fetchedAt,
        expiresAt: row.expiresAt,
      };
    },
    writeCache: async (db, scraped) => {
      const fetchedAt = new Date();
      const expiresAt = new Date(fetchedAt.getTime() + DAYS_14_MS);
      await db
        .insert(globalPageScrapeCache)
        .values({
          urlHash: hash,
          url: scraped.url,
          title: scraped.title,
          metaDescription: scraped.metaDescription,
          h1TagsJson: scraped.h1Tags,
          headingsJson: scraped.headings,
          schemaTypesJson: scraped.schemaTypes,
          wordCount: scraped.wordCount,
          cleanMarkdown: scraped.cleanMarkdown,
          scraperProvider: 'crawl4ai',
          fetchedAt,
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalPageScrapeCache.urlHash,
          set: {
            title: sql`excluded.title`,
            metaDescription: sql`excluded.meta_description`,
            h1TagsJson: sql`excluded.h1_tags_json`,
            headingsJson: sql`excluded.headings_json`,
            schemaTypesJson: sql`excluded.schema_types_json`,
            wordCount: sql`excluded.word_count`,
            cleanMarkdown: sql`excluded.clean_markdown`,
            fetchedAt: sql`excluded.fetched_at`,
            expiresAt: sql`excluded.expires_at`,
          },
        });
      return { fetchedAt, expiresAt };
    },
    runTier2: async () => {
      const [scraped] = await crawlPagesWithCrawl4Ai([ctx.url]);
      if (!scraped) return null;
      return {
        provider: 'crawl4ai',
        endpoint: '/crawl',
        data: scraped,
      };
    },
  });
}

export { estimateDataForSeoSerpCost };
