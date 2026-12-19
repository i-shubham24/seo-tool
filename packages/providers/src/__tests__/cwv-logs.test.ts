import { afterEach, describe, expect, it } from 'vitest';
import {
  buildSampleBotAccessLog,
  parseBotAccessLogs,
} from '../free/log-analyzer.js';
import {
  extractSitemapUrlsFromXml,
  runBulkTemplateCwvScan,
  selectDiverseTemplateUrls,
} from '../free/sitemap-cwv.js';

describe('Phase 2D sitemap CWV scanner & privacy-safe bot log analyzer', () => {
  afterEach(() => {
    delete process.env.MOCK_FREE_PROVIDERS;
  });

  it('extracts sitemap URLs and selects diverse template groups cleanly', () => {
    const xml = `
      <urlset>
        <url><loc>https://acme.com/</loc></url>
        <url><loc>https://acme.com/services/a</loc></url>
        <url><loc>https://acme.com/services/b</loc></url>
        <url><loc>https://acme.com/blog/post-1</loc></url>
        <url><loc>https://acme.com/pricing</loc></url>
      </urlset>
    `;
    const urls = extractSitemapUrlsFromXml(xml);
    expect(urls).toHaveLength(5);

    const diverse = selectDiverseTemplateUrls(urls, 4);
    expect(diverse).toEqual([
      'https://acme.com/',
      'https://acme.com/services/a',
      'https://acme.com/blog/post-1',
      'https://acme.com/pricing',
    ]);
  });

  it('runs multi-template CWV scans in mock mode at $0', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
    const results = await runBulkTemplateCwvScan({
      domain: 'acmedental.example.com',
      strategy: 'mobile',
      maxUrls: 4,
    });
    expect(results).toHaveLength(4);
    expect(results[0]?.templateGroup).toBe('/');
    expect(results[1]?.templateGroup).toBe('/services');
  });

  it('parses Search & AI bot hits, wasted crawl %, and Caddy JSON logs without storing IPs', () => {
    const sample = buildSampleBotAccessLog('acmedental.example.com');
    const summary = parseBotAccessLogs(sample);

    expect(summary.logFormat).toBe('combined');
    expect(summary.totalLines).toBe(10);
    expect(summary.botRequestsCount).toBe(9);
    expect(summary.searchBotHits.Googlebot).toBe(3);
    expect(summary.aiBotHits.GPTBot).toBe(2);
    expect(summary.aiBotHits.ClaudeBot).toBe(1);
    expect(summary.aiBotHits.PerplexityBot).toBe(1);
    expect(summary.wastedCrawlPct).toBeGreaterThan(20);
    expect(summary.topWastedPaths.some((p) => p.status === 404)).toBe(true);

    const caddyLine = JSON.stringify({
      status: 200,
      request: {
        uri: '/llms.txt',
        headers: { 'User-Agent': ['ClaudeBot/1.0'] },
      },
    });
    const caddySummary = parseBotAccessLogs(caddyLine);
    expect(caddySummary.logFormat).toBe('caddy_json');
    expect(caddySummary.aiBotHits.ClaudeBot).toBe(1);
  });
});
