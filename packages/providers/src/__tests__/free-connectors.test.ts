import { afterEach, describe, expect, it } from 'vitest';
import {
  domainCacheHash,
  keywordCacheHash,
  normalizeDomain,
  normalizeKeyword,
} from '../normalize.js';
import {
  GscQueryResponseSchema,
  fetchGscSearchAnalytics,
} from '../free/gsc.js';
import {
  fetchGa4OrganicMetrics,
  normalizeGa4Response,
} from '../free/ga4.js';
import {
  fetchBingLinkCounts,
  normalizeBingLinkCounts,
} from '../free/bing.js';
import {
  OpenPageRankBulkResponseSchema,
  chunkDomains,
  fetchOpenPageRankBulk,
} from '../free/openpagerank.js';
import {
  fetchPageSpeedSnapshot,
  normalizePageSpeedResponse,
} from '../free/pagespeed.js';

import gscFixture from '../free/__fixtures__/gsc-response.json' with { type: 'json' };
import ga4Fixture from '../free/__fixtures__/ga4-response.json' with { type: 'json' };
import bingFixture from '../free/__fixtures__/bing-link-counts.json' with { type: 'json' };
import oprFixture from '../free/__fixtures__/openpagerank-response.json' with { type: 'json' };
import pagespeedFixture from '../free/__fixtures__/pagespeed-response.json' with { type: 'json' };

describe('Canonical Normalization Helpers', () => {
  it('normalizes domains and computes deterministic 64-char sha256 keys', () => {
    expect(normalizeDomain('https://WWW.Example.com:8443/blog?a=1')).toBe(
      'example.com'
    );
    expect(normalizeKeyword('  Dental   Implants  Austin ')).toBe(
      'dental implants austin'
    );
    expect(domainCacheHash('example.com', 'us')).toHaveLength(64);
    expect(keywordCacheHash('SEO Tool', 'US', 'EN')).toHaveLength(64);
  });
});

describe('Free First-Party & Authority Connectors (Zod Fixtures)', () => {
  afterEach(() => {
    delete process.env.MOCK_FREE_PROVIDERS;
  });

  it('validates GSC fixture payload and supports MOCK_FREE_PROVIDERS=true', async () => {
    const parsed = GscQueryResponseSchema.parse(gscFixture);
    expect(parsed.rows).toHaveLength(3);

    process.env.MOCK_FREE_PROVIDERS = 'true';
    const rows = await fetchGscSearchAnalytics({
      gscPropertyUri: 'sc-domain:acmedental.example.com',
      refreshToken: 'mock-token',
      startDate: '2026-12-01',
      endDate: '2026-12-12',
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      metricDate: '2026-12-10',
      query: 'dental implants austin',
      clicks: 24,
      impressions: 210,
    });
  });

  it('validates GA4 fixture payload and formats YYYYMMDD -> YYYY-MM-DD', async () => {
    const normalized = normalizeGa4Response(ga4Fixture);
    expect(normalized).toHaveLength(2);
    expect(normalized[0]?.metricDate).toBe('2026-12-10');
    expect(normalized[0]?.organicSessions).toBe(148);

    process.env.MOCK_FREE_PROVIDERS = 'true';
    const rows = await fetchGa4OrganicMetrics({
      ga4PropertyId: 'properties/12345',
      refreshToken: 'mock-token',
      startDate: '2026-12-01',
      endDate: '2026-12-12',
    });
    expect(rows).toHaveLength(2);
  });

  it('validates Bing GetLinkCounts fixture payload', async () => {
    const normalized = normalizeBingLinkCounts(bingFixture);
    expect(normalized.referringDomainsCount).toBe(48);
    expect(normalized.totalLinksCount).toBe(29);
    expect(normalized.topReferrers[0]?.url).toBe('austindentalguide.org');

    process.env.MOCK_FREE_PROVIDERS = 'true';
    const liveMock = await fetchBingLinkCounts({
      bingSiteUrl: 'https://acmedental.example.com',
      credential: 'mock-key',
      authMode: 'apikey',
    });
    expect(liveMock.referringDomainsCount).toBe(48);
  });

  it('validates OpenPageRank fixture payload and chunks domains into groups of 100', async () => {
    const parsed = OpenPageRankBulkResponseSchema.parse(oprFixture);
    expect(parsed.data).toHaveLength(2);
    expect(parsed.data[0]?.open_page_rank).toBe(4.35);

    const manyDomains = Array.from(
      { length: 205 },
      (_, i) => `https://www.site-${i}.example.com/page`
    );
    const chunks = chunkDomains(manyDomains, 100);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(100);
    expect(chunks[2]).toHaveLength(5);

    process.env.MOCK_FREE_PROVIDERS = 'true';
    const mockOpr = await fetchOpenPageRankBulk([
      'https://www.acmedental.example.com/',
      'competitor-one.example.com',
    ]);
    expect(mockOpr).toHaveLength(2);
  });

  it('validates PageSpeed Insights fixture payload and extracts CWV snapshot', async () => {
    const cwv = normalizePageSpeedResponse(pagespeedFixture, 'mobile');
    expect(cwv.performanceScore).toBe(91);
    expect(cwv.lcpMs).toBe(2150);
    expect(cwv.inpMs).toBe(145);
    expect(cwv.cls).toBe(0.04);

    process.env.MOCK_FREE_PROVIDERS = 'true';
    const mockCwv = await fetchPageSpeedSnapshot('https://acmedental.example.com/');
    expect(mockCwv.performanceScore).toBe(91);
  });

  it('rejects malformed external payloads via Zod', () => {
    expect(() =>
      GscQueryResponseSchema.parse({ rows: [{ keys: ['bad'], clicks: 'NaN' }] })
    ).toThrow();
    expect(() =>
      OpenPageRankBulkResponseSchema.parse({
        data: [{ domain: 'x.com', open_page_rank: 99 }],
      })
    ).toThrow();
  });
});
