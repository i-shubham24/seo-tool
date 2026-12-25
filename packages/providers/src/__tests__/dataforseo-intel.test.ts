import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  describeDataForSeoError,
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
} from '../paid/dataforseo-intel.js';
import { fetchBacklinkIntersection } from '../paid/dataforseo.js';
import { ProviderHttpError } from '../http.js';
import { estimateIntelCostMicroUsd, intelKey } from '../services/intel-lookups.js';

// Spec 15: DataForSEO Labs / Backlinks intel responses are validated and normalised.

const prevMock = process.env.MOCK_PAID_PROVIDERS;
beforeAll(() => {
  process.env.MOCK_PAID_PROVIDERS = 'true';
});
afterAll(() => {
  process.env.MOCK_PAID_PROVIDERS = prevMock;
});

describe('Labs endpoints', () => {
  it('competitors_domain drops the target itself and keeps shared keywords + traffic', async () => {
    const res = await fetchLabsCompetitors({ domain: 'client.example', country: 'AU' });
    expect(res.isSandbox).toBe(true);
    expect(res.data.map((d) => d.domain)).toEqual(['rival-one.example', 'rival-two.example']);
    expect(res.data[0]).toMatchObject({ sharedKeywords: 64, organic: { etv: 5400, keywords: 820, pos1: 40 } });
  });

  it('domain_rank_overview gives organic metrics', async () => {
    const res = await fetchDomainRankOverview({ domain: 'client.example', country: 'AU' });
    expect(res.data).toMatchObject({ etv: 1250, keywords: 180, pos1: 6, pos2to3: 14, pos4to10: 41, isUp: 5 });
  });

  it('historical_rank_overview returns sorted monthly points with top3/top10', async () => {
    const res = await fetchHistoricalRankOverview({ domain: 'client.example', country: 'AU', dateFrom: '2026-01-01' });
    expect(res.data.map((p) => p.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(res.data[2]).toMatchObject({ etv: 1250, top3: 20, top10: 61 });
  });

  it('relevant_pages lists pages with traffic', async () => {
    const res = await fetchRelevantPages({ domain: 'rival-one.example', country: 'AU' });
    expect(res.data[0]).toMatchObject({ url: 'https://rival-one.example/truck-parts', etv: 2100, top3: 21 });
  });

  it('domain_intersection keeps both positions when intersections=true and only target1 otherwise', async () => {
    const shared = await fetchKeywordIntersection({ target1: 'client.example', target2: 'rival-one.example', intersections: true, country: 'AU' });
    expect(shared.data[0]).toMatchObject({ keyword: 'truck parts melbourne', firstPosition: 12, secondPosition: 3, searchVolume: 880 });
    const missing = await fetchKeywordIntersection({ target1: 'rival-one.example', target2: 'client.example', intersections: false, country: 'AU' });
    expect(missing.data[0]).toMatchObject({ keyword: 'heavy duty brake pads', firstPosition: 4, secondPosition: null });
  });

  it('refuses countries it cannot map to a DataForSEO location', async () => {
    await expect(fetchDomainRankOverview({ domain: 'a.example', country: 'ZZ' })).rejects.toThrow(/Unsupported country/);
  });
});

describe('Backlinks endpoints', () => {
  it('summary computes dofollow share and top breakdowns', async () => {
    const res = await fetchBacklinkSummary('client.example');
    expect(res.data).toMatchObject({ rank: 31, referringDomains: 164, backlinks: 1840, spamScore: 6, dofollowShare: 75 });
    expect(res.data.topCountries[0]).toEqual({ key: 'AU', count: 80 });
    expect(res.data.linkTypes.map((l) => l.key)).toEqual(['anchor', 'image', 'redirect']);
  });

  it('history is monthly and sorted', async () => {
    const res = await fetchBacklinkHistory('client.example', '2026-01-01');
    expect(res.data.map((p) => p.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(res.data[2]).toMatchObject({ referringDomains: 164, newReferringDomains: 9, lostReferringDomains: 3 });
  });

  it('referring domains (live and lost)', async () => {
    const live = await fetchReferringDomains({ domain: 'client.example', status: 'live' });
    expect(live.data.total).toBe(164);
    expect(live.data.rows[0]).toMatchObject({ domain: 'trucknews.example', dofollow: true });
    expect(live.data.rows[1]).toMatchObject({ domain: 'directory.example', dofollow: false, spamScore: 30 });
    const lost = await fetchReferringDomains({ domain: 'client.example', status: 'lost' });
    expect(lost.data.rows[0]).toMatchObject({ domain: 'oldblog.example', lostDate: '2026-11-20 10:00:00 +00:00' });
  });

  it('new backlinks, anchors and top linked pages', async () => {
    const links = await fetchNewBacklinks({ domain: 'client.example' });
    expect(links.data[0]).toMatchObject({ domainFrom: 'fleetblog.example', anchor: 'Client Truck Parts', dofollow: true, domainFromRank: 37 });
    const anchors = await fetchAnchors({ domain: 'client.example' });
    expect(anchors.data[0]).toMatchObject({ anchor: 'Client Truck Parts', referringDomains: 60, dofollowShare: 83 });
    const pages = await fetchTopLinkedPages({ domain: 'client.example' });
    expect(pages.data[0]).toMatchObject({ url: 'https://client.example/', referringDomains: 110 });
  });

  it('domain_intersection reads items[].domain_intersection["1"]', async () => {
    const res = await fetchDomainsLinkingToCompetitorNotYou({ competitor: 'rival-one.example', exclude: 'client.example' });
    expect(res.data).toEqual([
      { domain: 'industrymag.example', rank: 61, backlinks: 4, spamScore: 1 },
      { domain: 'supplierlist.example', rank: 33, backlinks: 2, spamScore: 12 },
    ]);
  });

  it('the older one-competitor backlink gap still parses its flat fixture', async () => {
    const res = await fetchBacklinkIntersection({ domainA: 'client.example', domainB: 'rival.example' });
    expect(Array.isArray(res.items)).toBe(true);
  });
});

describe('errors, keys and costs', () => {
  it('explains DataForSEO account problems in plain words', () => {
    const unverified = new ProviderHttpError(403, 'https://api.dataforseo.com', '{"status_code":40104,"status_message":"Please verify your account"}');
    expect(describeDataForSeoError(unverified)).toMatch(/not verified/);
    expect(describeDataForSeoError(new Error('DataForSEO error 40200: Payment Required.'))).toMatch(/balance is too low/);
    expect(describeDataForSeoError(new Error('socket hang up'))).toBeNull();
  });

  it('backlinks cache keys ignore the locale, Labs keys do not', () => {
    const a = intelKey({ kind: 'bl_summary', domain: 'www.Client.example' }, { country: 'AU', language: 'en' });
    const b = intelKey({ kind: 'bl_summary', domain: 'client.example' }, { country: 'US', language: 'es' });
    expect(a.hash).toBe(b.hash);
    const c = intelKey({ kind: 'labs_overview', domain: 'client.example' }, { country: 'AU', language: 'en' });
    const d = intelKey({ kind: 'labs_overview', domain: 'client.example' }, { country: 'US', language: 'en' });
    expect(c.hash).not.toBe(d.hash);
    expect(intelKey({ kind: 'labs_kw_shared', client: 'a.example', competitor: 'b.example' }, { country: 'AU', language: 'en' }).target).toBe('a.example|b.example');
  });

  it('cost estimates follow the account price list', () => {
    expect(estimateIntelCostMicroUsd('labs_overview')).toBe(12_120);
    expect(estimateIntelCostMicroUsd('labs_history')).toBe(120_000 + 12 * 1_200);
    expect(estimateIntelCostMicroUsd('bl_summary')).toBe(24_036);
    expect(estimateIntelCostMicroUsd('bl_gap')).toBe(24_000 + 100 * 36);
  });
});
