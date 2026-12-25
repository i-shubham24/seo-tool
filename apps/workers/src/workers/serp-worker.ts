import { and, eq, gte, gt, inArray, sql } from 'drizzle-orm';
import { getAdminDb, type Database } from '@seo/db';
import {
  apiUsageLedger,
  globalSerpCache,
  organization,
  projects,
  rankHistory,
  trackedKeywords,
} from '@seo/db/schema';
import {
  CircuitOpenError,
  estimateDataForSeoSerpCost,
  fetchSerpStandardResult,
  getReadySerpTasks,
  isOpenSerpCircuitOpen,
  normalizeDomain,
  normalizeKeyword,
  PAID_COST_ESTIMATES_MICRO_USD,
  postSerpStandardTasks,
  resolveLedgerMicroUsd,
  searchOpenSerpGoogle,
  searchSerper,
  serpHash,
  type CircuitBreakerStore,
} from '@seo/providers';
import {
  SerpJobPayloadSchema,
  type SerpJobPayload,
  type SerpPollMapping,
} from '../queues.js';

const DAYS_7_MS = 7 * 24 * 60 * 60 * 1000;
/** A daily-tracked keyword only reuses a cached result fetched within this window. */
const DAILY_CACHE_MAX_AGE_MS = 20 * 60 * 60 * 1000;

function isDueByFrequency(
  trackFrequency: string,
  lastCheckedAt: Date | null
): boolean {
  if (!lastCheckedAt) return true;
  const ageDays = (Date.now() - lastCheckedAt.getTime()) / (24 * 60 * 60 * 1000);
  // Daily checks run once per scheduler tick; 0.8 days tolerates scheduling jitter.
  if (trackFrequency === 'daily') return ageDays >= 0.8;
  if (trackFrequency === 'monthly') return ageDays >= 28;
  if (trackFrequency === 'biweekly') return ageDays >= 13;
  return ageDays >= 6.5; // weekly
}

function findDomainRankInResults(
  normalizedDomain: string,
  results: Array<{ rank: number; url: string }>
): { position: number | null; rankingUrl: string | null } {
  const target = normalizeDomain(normalizedDomain);
  for (const item of results) {
    if (normalizeDomain(item.url) === target) {
      return { position: item.rank, rankingUrl: item.url };
    }
  }
  return { position: null, rankingUrl: null };
}

/** Top 20 organic results as { domain, rank } for $0 organic share of voice (spec 15). */
export function topResultsForShareOfVoice(
  results: Array<{ rank: number; url: string }>
): Array<{ domain: string; rank: number }> {
  const out: Array<{ domain: string; rank: number }> = [];
  for (const r of [...results].sort((a, b) => a.rank - b.rank)) {
    if (!r.url || r.rank <= 0 || r.rank > 20) continue;
    let domain = '';
    try {
      domain = normalizeDomain(r.url);
    } catch {
      continue;
    }
    if (domain) out.push({ domain, rank: r.rank });
  }
  return out;
}

async function upsertRankAndTouchKeyword(
  db: Database,
  params: {
    organizationId: string;
    projectId: string;
    trackedKeywordId: string;
    position: number | null;
    rankingUrl: string | null;
    serpFeatures?: string[];
    topResults?: Array<{ domain: string; rank: number }>;
    source: 'openserp' | 'dataforseo' | 'serper';
  }
) {
  const checkedDate = new Date().toISOString().slice(0, 10);

  await db
    .insert(rankHistory)
    .values({
      organizationId: params.organizationId,
      projectId: params.projectId,
      trackedKeywordId: params.trackedKeywordId,
      checkedDate,
      position: params.position,
      rankingUrl: params.rankingUrl,
      serpFeaturesJson: params.serpFeatures ?? [],
      topResultsJson: params.topResults ?? [],
      source: params.source,
    })
    .onConflictDoUpdate({
      target: [
        rankHistory.trackedKeywordId,
        rankHistory.checkedDate,
        rankHistory.source,
      ],
      set: {
        position: sql`excluded.position`,
        rankingUrl: sql`excluded.ranking_url`,
        serpFeaturesJson: sql`excluded.serp_features_json`,
        topResultsJson: sql`excluded.top_results_json`,
      },
    });

  await db
    .update(trackedKeywords)
    .set({ lastCheckedAt: new Date() })
    .where(eq(trackedKeywords.id, params.trackedKeywordId));
}

async function upsertSerpCache(
  db: Database,
  params: {
    hash: string;
    query: string;
    country: string;
    language: string;
    device: 'desktop' | 'mobile';
    depth: number;
    organicResults: Array<{ rank: number; url: string; title: string; description: string }>;
    serpFeatures?: string[];
    provider: string;
  }
) {
  const fetchedAt = new Date();
  const expiresAt = new Date(fetchedAt.getTime() + DAYS_7_MS);
  await db
    .insert(globalSerpCache)
    .values({
      serpHash: params.hash,
      query: normalizeKeyword(params.query),
      country: params.country.toUpperCase(),
      language: params.language.toLowerCase(),
      device: params.device,
      depth: params.depth,
      organicResultsJson: params.organicResults,
      serpFeaturesJson: params.serpFeatures ?? [],
      provider: params.provider,
      fetchedAt,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: globalSerpCache.serpHash,
      set: {
        organicResultsJson: sql`excluded.organic_results_json`,
        serpFeaturesJson: sql`excluded.serp_features_json`,
        provider: sql`excluded.provider`,
        fetchedAt: sql`excluded.fetched_at`,
        expiresAt: sql`excluded.expires_at`,
      },
    });
}

async function getRemainingOrgBudget(
  db: Database,
  organizationId: string
): Promise<number> {
  const now = new Date();
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
  );
  const [orgRow] = await db
    .select({ monthlyApiBudgetCents: organization.monthlyApiBudgetCents })
    .from(organization)
    .where(eq(organization.id, organizationId));

  const budgetMicroUsd = (orgRow?.monthlyApiBudgetCents ?? 0) * 10_000;
  const [spendRow] = await db
    .select({
      spent: sql<number>`COALESCE(SUM(${apiUsageLedger.estimatedCostMicroUsd}), 0)::bigint`,
    })
    .from(apiUsageLedger)
    .where(
      and(
        eq(apiUsageLedger.organizationId, organizationId),
        gte(apiUsageLedger.createdAt, monthStart)
      )
    );

  return Math.max(0, budgetMicroUsd - Number(spendRow?.spent ?? 0));
}

export interface SerpWorkerResult {
  cacheHits: number;
  openSerpChecked: number;
  serperChecked?: number;
  standardQueuePosted: number;
  standardQueuePolled: number;
  skippedOverBudgetOrgs: number;
  requeuedPendingCount: number;
}

export async function processSerpJob(
  rawPayload: unknown,
  deps: {
    db?: Database;
    circuitStore?: CircuitBreakerStore;
    schedulePollJob?: (
      payload: Extract<SerpJobPayload, { type: 'poll-dataforseo-serp' }>,
      delayMs: number
    ) => Promise<void>;
  } = {}
): Promise<SerpWorkerResult> {
  const payload = SerpJobPayloadSchema.parse(rawPayload);
  const db = deps.db ?? getAdminDb();

  const pollDelayMs =
    process.env.SERP_POLL_DELAY_MS !== undefined
      ? Number(process.env.SERP_POLL_DELAY_MS)
      : 5 * 60 * 1000;

  if (payload.type === 'poll-dataforseo-serp') {
    const readyIds = new Set(await getReadySerpTasks());
    const pending: SerpPollMapping[] = [];
    let polled = 0;

    for (const mapping of payload.mappings) {
      if (!readyIds.has(mapping.taskId)) {
        pending.push(mapping);
        continue;
      }

      const result = await fetchSerpStandardResult(mapping.taskId);
      const hash = serpHash(
        mapping.keyword,
        mapping.country,
        mapping.language,
        mapping.device,
        mapping.depth,
        mapping.locationName
      );

      const organicNormalized = result.organicResults.map((r) => ({
        rank: r.rank,
        url: r.url,
        title: r.title,
        description: r.description,
      }));

      await upsertSerpCache(db, {
        hash,
        query: mapping.keyword,
        country: mapping.country,
        language: mapping.language,
        device: mapping.device,
        depth: mapping.depth,
        organicResults: organicNormalized,
        serpFeatures: result.serpFeatures,
        provider: 'dataforseo',
      });

      const match = findDomainRankInResults(
        mapping.normalizedDomain,
        organicNormalized
      );

      await upsertRankAndTouchKeyword(db, {
        organizationId: mapping.organizationId,
        projectId: mapping.projectId,
        trackedKeywordId: mapping.trackedKeywordId,
        position: match.position,
        rankingUrl: match.rankingUrl,
        serpFeatures: result.serpFeatures,
        topResults: topResultsForShareOfVoice(organicNormalized),
        source: 'dataforseo',
      });

      const recordedCost = resolveLedgerMicroUsd({
        costUsd: result.costUsd,
        fallbackMicroUsd: estimateDataForSeoSerpCost(mapping.depth),
        isSandbox: result.isSandbox,
      });

      await db.insert(apiUsageLedger).values({
        organizationId: mapping.organizationId,
        projectId: mapping.projectId,
        provider: 'dataforseo',
        endpoint: '/v3/serp/google/organic/task_get/advanced',
        queueMode: 'standard',
        estimatedCostMicroUsd: recordedCost,
        cacheHit: false,
        metadataJson: {
          sandbox: result.isSandbox,
          taskId: mapping.taskId,
          keyword: mapping.keyword,
          depth: mapping.depth,
        },
      });

      polled += 1;
    }

    if (pending.length > 0 && payload.attempt < 3 && deps.schedulePollJob) {
      await deps.schedulePollJob(
        {
          type: 'poll-dataforseo-serp',
          attempt: payload.attempt + 1,
          mappings: pending,
        },
        pollDelayMs
      );
    }

    return {
      cacheHits: 0,
      openSerpChecked: 0,
      standardQueuePosted: 0,
      standardQueuePolled: polled,
      skippedOverBudgetOrgs: 0,
      requeuedPendingCount: pending.length,
    };
  }

  // check-serp-batch
  const conditions = [eq(trackedKeywords.isActive, true)];
  if (payload.projectId) {
    conditions.push(eq(trackedKeywords.projectId, payload.projectId));
  }
  if (payload.keywordIds && payload.keywordIds.length > 0) {
    conditions.push(inArray(trackedKeywords.id, payload.keywordIds));
  }

  const kwRows = await db
    .select({
      id: trackedKeywords.id,
      organizationId: trackedKeywords.organizationId,
      projectId: trackedKeywords.projectId,
      keyword: trackedKeywords.keyword,
      country: trackedKeywords.country,
      language: trackedKeywords.language,
      device: trackedKeywords.device,
      trackFrequency: trackedKeywords.trackFrequency,
      locationName: trackedKeywords.locationName,
      maxDepth: trackedKeywords.maxDepth,
      lastCheckedAt: trackedKeywords.lastCheckedAt,
      normalizedDomain: projects.normalizedDomain,
    })
    .from(trackedKeywords)
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .where(and(...conditions));

  const dueKeywords = payload.keywordIds?.length
    ? kwRows
    : kwRows.filter((k) => isDueByFrequency(k.trackFrequency, k.lastCheckedAt));

  let cacheHits = 0;
  let openSerpChecked = 0;
  let serperChecked = 0;
  let standardQueuePosted = 0;
  let skippedOverBudgetOrgs = 0;

  const needStandardQueue: typeof dueKeywords = [];

  for (const kw of dueKeywords) {
    const device = kw.device === 'mobile' ? 'mobile' : 'desktop';
    const depth = ([10, 20, 50, 100].includes(kw.maxDepth)
      ? kw.maxDepth
      : 20) as 10 | 20 | 50 | 100;
    const hash = serpHash(kw.keyword, kw.country, kw.language, device, depth, kw.locationName);

    // 1. Check global_serp_cache (7-day TTL)
    const [cached] = await db
      .select()
      .from(globalSerpCache)
      .where(
        and(
          eq(globalSerpCache.serpHash, hash),
          gt(globalSerpCache.expiresAt, new Date())
        )
      );

    // Daily tracking needs today's result, not the 7-day shared cache entry.
    const cacheFreshEnough =
      cached &&
      (kw.trackFrequency !== 'daily' ||
        Date.now() - new Date(cached.fetchedAt).getTime() <= DAILY_CACHE_MAX_AGE_MS);

    if (cached && cacheFreshEnough) {
      // Older cache rows used Serper's raw shape (link/position): accept both.
      const results = ((cached.organicResultsJson ?? []) as Array<Record<string, unknown>>)
        .map((r) => ({ rank: Number(r.rank ?? r.position ?? 0), url: String(r.url ?? r.link ?? '') }))
        .filter((r) => r.url && r.rank > 0);
      const match = findDomainRankInResults(kw.normalizedDomain, results);
      await upsertRankAndTouchKeyword(db, {
        organizationId: kw.organizationId,
        projectId: kw.projectId,
        trackedKeywordId: kw.id,
        position: match.position,
        rankingUrl: match.rankingUrl,
        topResults: topResultsForShareOfVoice(results),
        source:
          cached.provider === 'dataforseo'
            ? 'dataforseo'
            : cached.provider === 'serper'
              ? 'serper'
              : 'openserp',
      });
      await db.insert(apiUsageLedger).values({
        organizationId: kw.organizationId,
        projectId: kw.projectId,
        provider: 'cache',
        endpoint: 'serp/google/search',
        queueMode: 'cache',
        estimatedCostMicroUsd: 0,
        cacheHit: true,
        metadataJson: { keyword: kw.keyword },
      });
      cacheHits += 1;
      continue;
    }

    // 2. Free OpenSERP (country-level desktop results only) unless the circuit is open
    const openSerpCanServe = device === 'desktop' && !kw.locationName;
    const circuitOpen = openSerpCanServe ? await isOpenSerpCircuitOpen(deps.circuitStore) : true;
    if (openSerpCanServe && !circuitOpen) {
      try {
        const openResults = await searchOpenSerpGoogle({
          query: kw.keyword,
          depth,
          country: kw.country,
          language: kw.language,
          circuitStore: deps.circuitStore,
        });

        // Google sometimes serves OpenSERP a cut-down page (e.g. 2 results). A short
        // list cannot prove the site is outside the top N, so use the paid fallback.
        const minExpected = Math.min(depth, 20) * 0.6;
        if (openResults.length < minExpected) {
          throw new Error(`OpenSERP returned ${openResults.length} of ${depth} results`);
        }

        await upsertSerpCache(db, {
          hash,
          query: kw.keyword,
          country: kw.country,
          language: kw.language,
          device,
          depth,
          organicResults: openResults,
          provider: 'openserp',
        });

        const match = findDomainRankInResults(kw.normalizedDomain, openResults);
        await upsertRankAndTouchKeyword(db, {
          organizationId: kw.organizationId,
          projectId: kw.projectId,
          trackedKeywordId: kw.id,
          position: match.position,
          rankingUrl: match.rankingUrl,
          topResults: topResultsForShareOfVoice(openResults),
          source: 'openserp',
        });

        await db.insert(apiUsageLedger).values({
          organizationId: kw.organizationId,
          projectId: kw.projectId,
          provider: 'openserp',
          endpoint: '/google/search',
          queueMode: 'local',
          estimatedCostMicroUsd: 0,
          cacheHit: false,
          metadataJson: { keyword: kw.keyword, depth },
        });
        openSerpChecked += 1;
        continue;
      } catch (err) {
        if (!(err instanceof CircuitOpenError)) {
          // OpenSERP failed transiently; queue for DataForSEO Standard Queue fallback
        }
      }
    }

    // 3. Serper (paid, ≈ $0.001/search): desktop, top 20, supports city-level location.
    if (device === 'desktop' && depth <= 20 && process.env.SERPER_API_KEY?.trim()) {
      // One Serper credit per 10-result page; depth 20 = pages 1 and 2.
      const pages = depth <= 10 ? 1 : 2;
      const cost = PAID_COST_ESTIMATES_MICRO_USD.serper_search * pages;
      const remaining = await getRemainingOrgBudget(db, kw.organizationId);
      if (remaining >= cost) {
        try {
          const results: Array<{ rank: number; url: string; title: string; description: string }> = [];
          for (let page = 1; page <= pages; page++) {
            const organic = await searchSerper({
              q: kw.keyword,
              gl: kw.country.toLowerCase(),
              hl: kw.language,
              num: 10,
              page,
              location: kw.locationName ?? undefined,
            });
            const offset = (page - 1) * 10;
            for (const o of organic) {
              // Serper may number page 2 as 1–10 or 11–20; normalise to absolute rank.
              const rank = o.position <= 10 ? o.position + offset : o.position;
              if (!results.some((r) => r.url === o.link)) {
                results.push({ rank, url: o.link, title: o.title, description: o.snippet ?? '' });
              }
            }
          }
          await upsertSerpCache(db, {
            hash,
            query: kw.keyword,
            country: kw.country,
            language: kw.language,
            device,
            depth,
            organicResults: results,
            provider: 'serper',
          });
          const match = findDomainRankInResults(kw.normalizedDomain, results);
          await upsertRankAndTouchKeyword(db, {
            organizationId: kw.organizationId,
            projectId: kw.projectId,
            trackedKeywordId: kw.id,
            position: match.position,
            rankingUrl: match.rankingUrl,
            topResults: topResultsForShareOfVoice(results),
            source: 'serper',
          });
          await db.insert(apiUsageLedger).values({
            organizationId: kw.organizationId,
            projectId: kw.projectId,
            provider: 'serper',
            endpoint: '/search',
            queueMode: 'live',
            estimatedCostMicroUsd: cost,
            cacheHit: false,
            metadataJson: { keyword: kw.keyword, depth, location: kw.locationName ?? null },
          });
          serperChecked += 1;
          continue;
        } catch {
          // Serper failed; fall through to the DataForSEO standard queue.
        }
      }
    }

    needStandardQueue.push(kw);
  }

  // 3. Batch remaining keywords per org via DataForSEO Standard Queue (budget-gated)
  const byOrg = new Map<string, typeof dueKeywords>();
  for (const kw of needStandardQueue) {
    const arr = byOrg.get(kw.organizationId) ?? [];
    arr.push(kw);
    byOrg.set(kw.organizationId, arr);
  }

  const allPollMappings: SerpPollMapping[] = [];

  for (const [orgId, orgKeywords] of byOrg.entries()) {
    const remainingMicroUsd = await getRemainingOrgBudget(db, orgId);
    const totalEstimated = orgKeywords.reduce(
      (s, k) => s + estimateDataForSeoSerpCost(k.maxDepth),
      0
    );

    if (remainingMicroUsd < totalEstimated) {
      console.warn(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'warn',
          service: 'serp-worker',
          msg: 'Skipping org SERP batch due to insufficient monthly API budget',
          organizationId: orgId,
          remainingMicroUsd,
          requiredMicroUsd: totalEstimated,
        })
      );
      skippedOverBudgetOrgs += 1;
      continue;
    }

    for (let i = 0; i < orgKeywords.length; i += 100) {
      const chunk = orgKeywords.slice(i, i + 100);
      const posted = await postSerpStandardTasks(
        chunk.map((k) => ({
          keyword: k.keyword,
          country: k.country,
          language: k.language,
          device: k.device === 'mobile' ? 'mobile' : 'desktop',
          depth: ([10, 20, 50, 100].includes(k.maxDepth) ? k.maxDepth : 20) as
            | 10
            | 20
            | 50
            | 100,
          ...(k.locationName ? { locationName: k.locationName } : {}),
          tag: k.id,
        }))
      );

      for (let idx = 0; idx < posted.taskIds.length; idx++) {
        const t = posted.taskIds[idx];
        const kw = chunk[idx];
        if (!t || !kw) continue;
        allPollMappings.push({
          taskId: t.taskId,
          trackedKeywordId: kw.id,
          projectId: kw.projectId,
          organizationId: kw.organizationId,
          normalizedDomain: kw.normalizedDomain,
          keyword: kw.keyword,
          country: kw.country,
          language: kw.language,
          device: kw.device === 'mobile' ? 'mobile' : 'desktop',
          depth: ([10, 20, 50, 100].includes(kw.maxDepth) ? kw.maxDepth : 20) as
            | 10
            | 20
            | 50
            | 100,
          locationName: kw.locationName,
        });
      }
      standardQueuePosted += posted.taskIds.length;
    }
  }

  if (allPollMappings.length > 0 && deps.schedulePollJob) {
    await deps.schedulePollJob(
      {
        type: 'poll-dataforseo-serp',
        attempt: 1,
        mappings: allPollMappings,
      },
      pollDelayMs
    );
  }

  return {
    cacheHits,
    openSerpChecked,
    serperChecked,
    standardQueuePosted,
    standardQueuePolled: 0,
    skippedOverBudgetOrgs,
    requeuedPendingCount: 0,
  };
}
