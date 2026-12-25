/**
 * View model for the advanced Backlinks area (spec 15). Cache-only: $0, no provider calls.
 */
import { getAdminDb } from '@seo/db';
import {
  estimateIntelCostMicroUsd,
  intelKey,
  pickIntel,
  readIntelCache,
  type AnchorRow,
  type BacklinkHistoryPoint,
  type BacklinkRow,
  type BacklinkSummary,
  type IntelRequest,
  type LinkedPageRow,
  type ReferringDomainRow,
} from '@seo/providers';
import { mergeLinkOpportunities, type LinkOpportunity } from './intel-math';

/** Link opportunities compare you with at most this many competitors (one call each). */
export const MAX_LINK_GAP_COMPETITORS = 10;

export const PROFILE_KINDS = [
  'bl_summary',
  'bl_history',
  'bl_ref_live',
  'bl_ref_lost',
  'bl_new',
  'bl_anchors',
  'bl_pages',
] as const;

export interface BacklinkIntelView {
  profile: {
    fetchedAt: string | null;
    summary: BacklinkSummary | null;
    history: BacklinkHistoryPoint[];
    referringDomains: { total: number; rows: ReferringDomainRow[] } | null;
    lostDomains: { total: number; rows: ReferringDomainRow[] } | null;
    newLinks: BacklinkRow[];
    anchors: AnchorRow[];
    pages: LinkedPageRow[];
  };
  comparison: Array<{ domain: string; isClient: boolean; summary: BacklinkSummary | null; fetchedAt: string | null }>;
  opportunities: { fetchedAt: string | null; competitorsChecked: string[]; rows: LinkOpportunity[] };
  costs: { profile: number; comparePerCompetitor: number; opportunitiesPerCompetitor: number };
}

export async function loadBacklinkIntel(params: {
  clientDomain: string;
  competitors: string[];
}): Promise<BacklinkIntelView> {
  const client = params.clientDomain;
  const loc = { country: 'XX', language: '-' };
  const gapCompetitors = params.competitors.slice(0, MAX_LINK_GAP_COMPETITORS);

  const requests: IntelRequest[] = [
    ...PROFILE_KINDS.map((kind) => ({ kind, domain: client }) as IntelRequest),
    ...params.competitors.map((d) => ({ kind: 'bl_summary', domain: d }) as IntelRequest),
    ...gapCompetitors.map((c) => ({ kind: 'bl_gap', client, competitor: c }) as IntelRequest),
  ];
  const cache = await readIntelCache(getAdminDb(), requests.map((r) => intelKey(r, loc).hash), {
    includeExpired: true, // paid data stays visible until refreshed (docs/17)
  });

  const summary = pickIntel(cache, { kind: 'bl_summary', domain: client }, loc);
  const history = pickIntel(cache, { kind: 'bl_history', domain: client }, loc);
  const refLive = pickIntel(cache, { kind: 'bl_ref_live', domain: client }, loc);
  const refLost = pickIntel(cache, { kind: 'bl_ref_lost', domain: client }, loc);
  const newLinks = pickIntel(cache, { kind: 'bl_new', domain: client }, loc);
  const anchors = pickIntel(cache, { kind: 'bl_anchors', domain: client }, loc);
  const pages = pickIntel(cache, { kind: 'bl_pages', domain: client }, loc);
  const times = [summary, history, refLive, refLost, newLinks, anchors, pages]
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .map((x) => x.fetchedAt);
  const oldest = times.length ? new Date(Math.min(...times.map((t) => t.getTime()))) : null;

  const comparison = [client, ...params.competitors].map((d) => {
    const hit = pickIntel(cache, { kind: 'bl_summary', domain: d }, loc);
    return { domain: d, isClient: d === client, summary: hit?.data ?? null, fetchedAt: hit ? hit.fetchedAt.toISOString() : null };
  });

  const gapHits = gapCompetitors
    .map((c) => ({ competitor: c, hit: pickIntel(cache, { kind: 'bl_gap', client, competitor: c }, loc) }))
    .filter((g) => g.hit !== null);
  const gapOldest = gapHits.length
    ? new Date(Math.min(...gapHits.map((g) => g.hit!.fetchedAt.getTime())))
    : null;

  return {
    profile: {
      fetchedAt: oldest ? oldest.toISOString() : null,
      summary: summary?.data ?? null,
      history: history?.data ?? [],
      referringDomains: refLive?.data ?? null,
      lostDomains: refLost?.data ?? null,
      newLinks: newLinks?.data ?? [],
      anchors: anchors?.data ?? [],
      pages: pages?.data ?? [],
    },
    comparison,
    opportunities: {
      fetchedAt: gapOldest ? gapOldest.toISOString() : null,
      competitorsChecked: gapHits.map((g) => g.competitor),
      rows: mergeLinkOpportunities(
        gapHits.map((g) => ({ competitor: g.competitor, rows: g.hit!.data })),
        [client, ...params.competitors]
      ),
    },
    costs: {
      profile: PROFILE_KINDS.reduce((s, k) => s + estimateIntelCostMicroUsd(k), 0),
      comparePerCompetitor: estimateIntelCostMicroUsd('bl_summary'),
      opportunitiesPerCompetitor: estimateIntelCostMicroUsd('bl_gap'),
    },
  };
}
