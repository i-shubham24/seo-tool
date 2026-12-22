import { afterEach, describe, expect, it } from 'vitest';
import {
  checkSitemapUrlHealth,
  diffSitemapUrls,
  fetchAndDiffSitemap,
  isBrokenStatus,
  parseSitemapXmlUrls,
  pickHealthCheckSample,
} from '../src/free/index.js';

const ORIGINAL_MOCK = process.env.MOCK_FREE_PROVIDERS;

afterEach(() => {
  if (ORIGINAL_MOCK === undefined) delete process.env.MOCK_FREE_PROVIDERS;
  else process.env.MOCK_FREE_PROVIDERS = ORIGINAL_MOCK;
});

describe('M9 Sitemap Watcher', () => {
  it('parses urlset & sitemapindex XML and computes added/removed diffs', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://www.aurextruckparts.com.au/</loc></url>
        <url><loc>https://www.aurextruckparts.com.au/shop</loc></url>
        <url><loc>https://www.aurextruckparts.com.au/shop/new-hinges</loc></url>
      </urlset>`;

    const parsed = parseSitemapXmlUrls(xml);
    expect(parsed.pageUrls).toHaveLength(3);

    const diff = diffSitemapUrls(
      'https://www.aurextruckparts.com.au/sitemap.xml',
      parsed.pageUrls,
      [
        'https://www.aurextruckparts.com.au/',
        'https://www.aurextruckparts.com.au/shop',
        'https://www.aurextruckparts.com.au/old-removed-page',
      ]
    );

    expect(diff.totalUrls).toBe(3);
    expect(diff.addedUrls).toEqual(['https://www.aurextruckparts.com.au/shop/new-hinges']);
    expect(diff.removedUrls).toEqual(['https://www.aurextruckparts.com.au/old-removed-page']);
  });

  it('rejects private/localhost SSRF sitemap URLs and works in mock mode', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
    await expect(
      fetchAndDiffSitemap({ sitemapUrl: 'http://127.0.0.1/sitemap.xml' })
    ).rejects.toThrow();

    const mocked = await fetchAndDiffSitemap({
      sitemapUrl: 'https://www.aurextruckparts.com.au/sitemap.xml',
      previousUrls: ['https://www.aurextruckparts.com.au/'],
    });
    expect(mocked.totalUrls).toBe(3);
    expect(mocked.addedUrls.length).toBe(2);
  });

  it('samples added URLs first, then spreads across the rest', () => {
    const urls = Array.from({ length: 100 }, (_, i) => `https://a.com/p${i}`);
    const sample = pickHealthCheckSample(urls, ['https://a.com/p99', 'https://a.com/p50'], 10);
    expect(sample).toHaveLength(10);
    expect(sample.slice(0, 2)).toEqual(['https://a.com/p99', 'https://a.com/p50']);
    expect(new Set(sample).size).toBe(10);
  });

  it('flags 404/410/5xx, falls back to GET on 405, and ignores redirects & network errors', async () => {
    expect([404, 410, 500, 503].every(isBrokenStatus)).toBe(true);
    expect([200, 301, 302, 403, 0].some(isBrokenStatus)).toBe(false);

    const calls: string[] = [];
    const statuses: Record<string, number> = {
      'https://a.com/ok': 200,
      'https://a.com/gone': 410,
      'https://a.com/missing': 404,
      'https://a.com/moved': 301,
      'https://a.com/err': 502,
    };
    const fetchImpl = async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url}`);
      if (url === 'https://a.com/head-405') return { status: init.method === 'HEAD' ? 405 : 404 };
      if (url === 'https://a.com/offline') throw new Error('ECONNRESET');
      expect(init.redirect).toBe('manual');
      return { status: statuses[url] ?? 200 };
    };
    const broken = await checkSitemapUrlHealth(
      [...Object.keys(statuses), 'https://a.com/head-405', 'https://a.com/offline', 'http://127.0.0.1/x'],
      { fetchImpl, concurrency: 3, skipDnsLookup: true }
    );
    expect(broken.sort((a, b) => a.url.localeCompare(b.url))).toEqual([
      { url: 'https://a.com/err', status: 502 },
      { url: 'https://a.com/gone', status: 410 },
      { url: 'https://a.com/head-405', status: 404 },
      { url: 'https://a.com/missing', status: 404 },
    ]);
    expect(calls).toContain('GET https://a.com/head-405');
    // SSRF-blocked URL is never fetched
    expect(calls.some((c) => c.includes('127.0.0.1'))).toBe(false);
  });
});

import { normalizeOpenSerpItem } from '../src/sidecars/openserp.js';
describe('OpenSERP v2.1 result normalisation', () => {
  it('replaces opaque Google goto redirects with the result domain and keeps the snippet', () => {
    const n = normalizeOpenSerpItem({
      rank: 1,
      url: 'https://www.google.com/goto?url=CAESewHEIkXX',
      title: 'Truck Parts in Melbourne',
      snippet: 'Find and compare truck parts',
      domain: 'yellowpages.com.au',
    });
    expect(n).toEqual({ rank: 1, url: 'https://yellowpages.com.au/', title: 'Truck Parts in Melbourne', description: 'Find and compare truck parts' });
  });
  it('unwraps classic /url?q= redirects and leaves normal URLs alone', () => {
    expect(normalizeOpenSerpItem({ rank: 2, url: 'https://www.google.com.au/url?q=https://a.com/x', title: 't' }).url).toBe('https://a.com/x');
    expect(normalizeOpenSerpItem({ rank: 3, url: 'https://b.com/y', title: 't', description: 'd' })).toMatchObject({ url: 'https://b.com/y', description: 'd' });
  });
});
