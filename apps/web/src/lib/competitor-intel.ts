/**
 * View model for the Competitors page (spec 15). Reads only stored data and the shared
 * intel cache: building this costs $0 and never calls a provider.
 */
import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  globalDomainCache,
  projectCompetitors,
  projects,
  rankHistory,
  trackedKeywords,
  vOrgMonthlyApiSpend,
} from '@seo/db/schema';
import {
  domainHash,
  estimateIntelCostMicroUsd,
  intelKey,
  pickIntel,
  readIntelCache,
  type CompetitorSuggestion,
  type IntelRequest,
  type MonthlyOrganicPoint,
  type OrganicMetrics,
  type TopPage,
} from '@seo/providers';
import { AuthError, type SessionContext } from './rbac';
import { maxActiveCompetitors } from './limits';
import {
  buildKeywordGap,
  computeShareOfVoice,
  countGapBuckets,
  shareOfVoiceTrend,
  suggestCompetitorsFromSerps,
  type GapBucket,
  type GapRow,
  type KeywordSerpSnapshot,
  type SerpCompetitorSuggestion,
  type ShareOfVoiceRow,
} from './intel-math';

/** The keyword gap compares you with at most this many competitors at once. */
export const MAX_GAP_COMPETITORS = 5;

export interface CompetitorIntelView {
  project: {
    id: string;
    name: string;
    domain: string;
    normalizedDomain: string;
    targetCountry: string;
    targetLanguage: string;
  };
  competitors: Array<{ id: string; domain: string }>;
  maxCompetitors: number;
  budget: { budgetMicroUsd: number; spentMicroUsd: number; remainingMicroUsd: number };
  dataForSeoEnv: string;
  costs: {
    discover: number;
    overviewPerDomain: number;
    gapPerCompetitor: number;
    topPages: number;
    history: number;
  };
  suggestions: {
    fromSerps: SerpCompetitorSuggestion[];
    fromDataForSeo: { fetchedAt: string; rows: CompetitorSuggestion[] } | null;
  };
  overview: Array<{
    domain: string;
    isClient: boolean;
    organic: OrganicMetrics | null;
    fetchedAt: string | null;
    authority: number | null;
    referringDomains: number | null;
    backlinkRank: number | null;
  }>;
  shareOfVoice: {
    keywordsCounted: number;
    trackedKeywords: number;
    lastChecked: string | null;
    rows: ShareOfVoiceRow[];
    trend: Array<Record<string, number | string>>;
  };
  gap: {
    competitors: string[];
    fetchedAt: string | null;
    rows: GapRow[];
    counts: Record<GapBucket, number>;
  };
  topPages: Record<string, { fetchedAt: string; rows: TopPage[] }>;
  history: Record<string, { fetchedAt: string; points: MonthlyOrganicPoint[] }>;
}

export async function loadCompetitorIntel(ctx: SessionContext, projectId: string): Promise<CompetitorIntelView> {
  const state = await withTenantContext(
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
        .where(eq(projects.id, projectId));
      if (!project) throw new AuthError(404, 'Project not found');

      const competitors = await tx
        .select({ id: projectCompetitors.id, domain: projectCompetitors.normalizedDomain })
        .from(projectCompetitors)
        .where(and(eq(projectCompetitors.projectId, projectId), eq(projectCompetitors.isActive, true)))
        .orderBy(asc(projectCompetitors.normalizedDomain));

      const [spend] = await tx
        .select()
        .from(vOrgMonthlyApiSpend)
        .where(eq(vOrgMonthlyApiSpend.organizationId, ctx.orgId));

      const kws = await tx
        .select({ id: trackedKeywords.id })
        .from(trackedKeywords)
        .where(and(eq(trackedKeywords.projectId, projectId), eq(trackedKeywords.isActive, true)));

      const since = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
      const ranks = kws.length
        ? await tx
            .select({
              trackedKeywordId: rankHistory.trackedKeywordId,
              checkedDate: rankHistory.checkedDate,
              topResultsJson: rankHistory.topResultsJson,
            })
            .from(rankHistory)
            .where(
              and(
                eq(rankHistory.projectId, projectId),
                inArray(rankHistory.trackedKeywordId, kws.map((k) => k.id)),
                gte(rankHistory.checkedDate, since)
              )
            )
        : [];

      return { project, competitors, spend: spend ?? null, keywordCount: kws.length, ranks };
    }
  );

  const { project, competitors } = state;
  const loc = { country: project.targetCountry, language: project.targetLanguage };
  const client = project.normalizedDomain;
  const domains = [client, ...competitors.map((c) => c.domain)];
  const gapCompetitors = competitors.slice(0, MAX_GAP_COMPETITORS).map((c) => c.domain);

  // ---- One batched cache read for everything the page can show ($0) ----
  const requests: IntelRequest[] = [{ kind: 'labs_competitors', domain: client }];
  for (const d of domains) {
    requests.push(
      { kind: 'labs_overview', domain: d },
      { kind: 'labs_history', domain: d },
      { kind: 'labs_top_pages', domain: d },
      { kind: 'bl_summary', domain: d }
    );
  }
  for (const c of gapCompetitors) {
    requests.push({ kind: 'labs_kw_shared', client, competitor: c }, { kind: 'labs_kw_missing', client, competitor: c });
  }
  const admin = getAdminDb();
  const cache = await readIntelCache(admin, requests.map((r) => intelKey(r, loc).hash), {
    includeExpired: true, // paid data stays visible until refreshed (docs/17)
  });

  const authorityRows = await admin
    .select({
      normalizedDomain: globalDomainCache.normalizedDomain,
      openPageRank: globalDomainCache.openPageRank,
      referringDomainsCount: globalDomainCache.referringDomainsCount,
    })
    .from(globalDomainCache)
    .where(inArray(globalDomainCache.domainHash, domains.map((d) => domainHash(d, project.targetCountry))));
  const authority = new Map(authorityRows.map((a) => [a.normalizedDomain, a]));

  // ---- Share of voice + free suggestions from rank checks ----
  const snaps: KeywordSerpSnapshot[] = state.ranks.map((r) => ({
    keywordId: r.trackedKeywordId,
    checkedDate: String(r.checkedDate),
    topResults: Array.isArray(r.topResultsJson)
      ? (r.topResultsJson as Array<{ domain?: unknown; rank?: unknown }>)
          .map((t) => ({ domain: String(t.domain ?? ''), rank: Number(t.rank ?? 0) }))
          .filter((t) => t.domain && t.rank > 0)
      : [],
  }));
  const sovDomains = domains.map((d) => ({ domain: d, isClient: d === client }));
  const sovRows = computeShareOfVoice(snaps, sovDomains);
  const withResults = snaps.filter((s) => s.topResults.length > 0);
  const lastChecked = withResults.reduce<string | null>((m, s) => (!m || s.checkedDate > m ? s.checkedDate : m), null);
  const keywordsCounted = new Set(withResults.map((s) => s.keywordId)).size;

  // ---- Overview rows ----
  const overview = domains.map((d) => {
    const ov = pickIntel(cache, { kind: 'labs_overview', domain: d }, loc);
    const bl = pickIntel(cache, { kind: 'bl_summary', domain: d }, loc);
    const auth = authority.get(d);
    return {
      domain: d,
      isClient: d === client,
      organic: ov?.data ?? null,
      fetchedAt: ov ? ov.fetchedAt.toISOString() : null,
      authority: auth?.openPageRank !== null && auth?.openPageRank !== undefined ? Number(auth.openPageRank) : null,
      referringDomains: bl?.data.referringDomains ?? auth?.referringDomainsCount ?? null,
      backlinkRank: bl?.data.rank ?? null,
    };
  });

  // ---- Keyword gap (only competitors with both halves cached) ----
  const gapInputs = [];
  let gapFetchedAt: Date | null = null;
  for (const c of gapCompetitors) {
    const shared = pickIntel(cache, { kind: 'labs_kw_shared', client, competitor: c }, loc);
    const missing = pickIntel(cache, { kind: 'labs_kw_missing', client, competitor: c }, loc);
    if (!shared || !missing) continue;
    gapInputs.push({ competitor: c, shared: shared.data, missing: missing.data });
    for (const t of [shared.fetchedAt, missing.fetchedAt]) {
      if (!gapFetchedAt || t < gapFetchedAt) gapFetchedAt = t;
    }
  }
  const gapRows = buildKeywordGap(gapInputs);

  const topPages: CompetitorIntelView['topPages'] = {};
  const history: CompetitorIntelView['history'] = {};
  for (const d of domains) {
    const tp = pickIntel(cache, { kind: 'labs_top_pages', domain: d }, loc);
    if (tp) topPages[d] = { fetchedAt: tp.fetchedAt.toISOString(), rows: tp.data };
    const h = pickIntel(cache, { kind: 'labs_history', domain: d }, loc);
    if (h) history[d] = { fetchedAt: h.fetchedAt.toISOString(), points: h.data };
  }

  const labsSuggestions = pickIntel(cache, { kind: 'labs_competitors', domain: client }, loc);
  const budgetMicroUsd = ctx.organization.monthlyApiBudgetCents * 10_000;

  return {
    project,
    competitors,
    maxCompetitors: maxActiveCompetitors(),
    budget: state.spend
      ? {
          budgetMicroUsd: Number(state.spend.budgetMicroUsd),
          spentMicroUsd: Number(state.spend.spentMicroUsd),
          remainingMicroUsd: Number(state.spend.remainingMicroUsd),
        }
      : { budgetMicroUsd, spentMicroUsd: 0, remainingMicroUsd: budgetMicroUsd },
    dataForSeoEnv: process.env.DATAFORSEO_ENV ?? 'sandbox',
    costs: {
      discover: estimateIntelCostMicroUsd('labs_competitors'),
      overviewPerDomain: estimateIntelCostMicroUsd('labs_overview'),
      gapPerCompetitor: estimateIntelCostMicroUsd('labs_kw_shared') + estimateIntelCostMicroUsd('labs_kw_missing'),
      topPages: estimateIntelCostMicroUsd('labs_top_pages'),
      history: estimateIntelCostMicroUsd('labs_history'),
    },
    suggestions: {
      fromSerps: suggestCompetitorsFromSerps(snaps, domains),
      fromDataForSeo: labsSuggestions
        ? {
            fetchedAt: labsSuggestions.fetchedAt.toISOString(),
            rows: labsSuggestions.data.filter((s) => !domains.includes(s.domain)),
          }
        : null,
    },
    overview,
    shareOfVoice: {
      keywordsCounted,
      trackedKeywords: state.keywordCount,
      lastChecked,
      rows: sovRows,
      trend: shareOfVoiceTrend(snaps, domains),
    },
    gap: {
      competitors: gapInputs.map((g) => g.competitor),
      fetchedAt: gapFetchedAt ? (gapFetchedAt as Date).toISOString() : null,
      rows: gapRows,
      counts: countGapBuckets(gapRows),
    },
    topPages,
    history,
  };
}
