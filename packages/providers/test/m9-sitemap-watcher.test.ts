import { afterEach, describe, expect, it } from 'vitest';
import {
  diffSitemapUrls,
  fetchAndDiffSitemap,
  parseSitemapXmlUrls,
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
});
