import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { estimateKeywordDifficulty, difficultyLabel } from '../free/keyword-difficulty.js';
import { buildGrid, placeMatchesTarget } from '../services/local-grid.js';
import { searchSerperMaps } from '../paid/serper.js';
import { fetchMozSiteMetrics, isMozConfigured } from '../paid/moz.js';
import {
  adsApiVersion,
  generatePlannerKeywordIdeas,
  isKeywordPlannerReady,
} from '../free/google-ads.js';

const urls = (domains: string[]) => domains.map((d, i) => ({ rank: i + 1, url: `https://${d}/page` }));

describe('keyword difficulty estimator', () => {
  it('scores a top 10 of strong domains as hard and weak domains as easy', () => {
    const strong = ['a.com', 'b.com', 'c.com', 'd.com', 'e.com', 'f.com', 'g.com', 'h.com', 'i.com', 'j.com'];
    const hard = estimateKeywordDifficulty({
      results: urls(strong),
      authority: new Map(strong.map((d) => [d, 8])),
    });
    expect(hard?.score).toBeGreaterThanOrEqual(70);
    expect(hard?.label).toBe('Very hard');
    expect(hard?.coverage).toBe(10);

    const weak = ['reddit.com', 'x1.com.au', 'x2.com.au', 'x3.com.au', 'quora.com'];
    const easy = estimateKeywordDifficulty({ results: urls(weak), authority: new Map(weak.map((d) => [d, 1])) });
    expect(easy?.score).toBeLessThan(15);
    expect(easy?.coverage).toBe(5);
  });

  it('uses the parent domain authority for subdomains and only discounts forums', () => {
    const results = urls(['en.wikipedia.org', 'shop.example.com.au', 'reddit.com', 'small.com.au']);
    const kd = estimateKeywordDifficulty({
      results,
      authority: new Map([['wikipedia.org', 9], ['example.com.au', 4], ['reddit.com', 9], ['small.com.au', 1]]),
    });
    expect(kd?.coverage).toBe(4);
    expect(kd?.topDomains[0]?.authority).toBe(9);
    expect(kd?.topDomains[1]?.authority).toBe(4);
  });

  it('returns null (unknown) when most of the top 10 has no authority data', () => {
    const domains = ['a.com', 'b.com', 'c.com', 'd.com', 'e.com', 'f.com'];
    expect(estimateKeywordDifficulty({ results: urls(domains), authority: new Map([['a.com', 5]]) })).toBeNull();
  });

  it('weights position 1 more than position 10', () => {
    const domains = ['top.com', 'p2.com', 'p3.com', 'p4.com', 'p5.com', 'p6.com', 'p7.com', 'p8.com', 'p9.com', 'last.com'];
    const base = new Map(domains.map((d) => [d, 4]));
    const strongTop = estimateKeywordDifficulty({ results: urls(domains), authority: new Map([...base, ['top.com', 9]]) });
    const strongLast = estimateKeywordDifficulty({ results: urls(domains), authority: new Map([...base, ['last.com', 9]]) });
    expect(strongTop!.score).toBeGreaterThan(strongLast!.score);
  });

  it('returns null with fewer than 3 results and labels bands', () => {
    expect(estimateKeywordDifficulty({ results: urls(['a.com', 'b.com']), authority: new Map() })).toBeNull();
    expect(difficultyLabel(10)).toBe('Very easy');
    expect(difficultyLabel(45)).toBe('Possible');
    expect(difficultyLabel(85)).toBe('Very hard');
  });
});

describe('local grid', () => {
  it('builds an N×N grid centred on the business, north at the top', () => {
    const g = buildGrid(-37.65, 144.96, 5, 2);
    expect(g).toHaveLength(25);
    const center = g.find((p) => p.row === 2 && p.col === 2)!;
    expect(center.lat).toBeCloseTo(-37.65, 6);
    expect(center.lng).toBeCloseTo(144.96, 6);
    const north = g.find((p) => p.row === 0 && p.col === 2)!;
    expect(north.lat).toBeGreaterThan(center.lat);
    // 2 points × 2 km ≈ 4 km ≈ 0.0359° latitude
    expect(north.lat - center.lat).toBeCloseTo(4 / 111.32, 4);
  });

  it('matches the business by CID, website domain, or exact name', () => {
    const target = { name: 'Aurex Truck Parts', domain: 'aurextruckparts.com.au', cid: '123', lat: 0, lng: 0 };
    expect(placeMatchesTarget({ position: 1, title: 'Other', cid: '123' }, target)).toBe(true);
    expect(
      placeMatchesTarget({ position: 1, title: 'Other', website: 'https://www.aurextruckparts.com.au/' }, target)
    ).toBe(true);
    expect(placeMatchesTarget({ position: 1, title: 'aurex truck parts' }, target)).toBe(true);
    expect(placeMatchesTarget({ position: 1, title: 'Aurex Trucks', website: 'https://aurex.example.com' }, target)).toBe(false);
  });
});

describe('provider clients (mocked)', () => {
  beforeEach(() => {
    process.env.MOCK_PAID_PROVIDERS = 'true';
    process.env.MOCK_FREE_PROVIDERS = 'true';
  });
  afterEach(() => {
    delete process.env.MOCK_PAID_PROVIDERS;
    delete process.env.MOCK_FREE_PROVIDERS;
    delete process.env.MOZ_API_TOKEN;
    delete process.env.GOOGLE_ADS_API_VERSION;
    delete process.env.GOOGLE_ADS_ACCESS_LEVEL;
  });

  it('parses Serper Maps places and reports 3 credits per call', async () => {
    const res = await searchSerperMaps({ q: 'truck parts', lat: -37.8, lng: 144.9, gl: 'au' });
    expect(res.credits).toBe(3);
    expect(res.places[0]).toMatchObject({ position: 1, title: expect.any(String) });
    expect(typeof res.places[0]?.latitude).toBe('number');
  });

  it('maps Moz site metrics to referring domains, links and DA', async () => {
    expect(isMozConfigured()).toBe(false);
    process.env.MOZ_API_TOKEN = 'x';
    expect(isMozConfigured()).toBe(true);
    const m = await fetchMozSiteMetrics('https://www.AcmeDental.example.com/');
    expect(m).toMatchObject({
      domain: 'acmedental.example.com',
      domainAuthority: 24,
      linkingRootDomains: 87,
      externalLinks: 1450,
    });
  });

  it('uses a supported Google Ads API version and gates Keyword Planner on access level', async () => {
    expect(adsApiVersion()).toBe('v26');
    process.env.GOOGLE_ADS_API_VERSION = 'v18x';
    expect(adsApiVersion()).toBe('v26');
    process.env.GOOGLE_ADS_ACCESS_LEVEL = 'test';
    expect(isKeywordPlannerReady()).toBe(false);
    const ideas = await generatePlannerKeywordIdeas({
      accessToken: 't',
      seedKeywords: ['truck parts'],
      country: 'AU',
      language: 'en',
    });
    expect(ideas[0]).toMatchObject({ keyword: 'truck parts', avgMonthlySearches: 880 });
  });
});
