import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectTechFromResponse } from '../free/tech-detect.js';
import { computeEntityGap, type PageEntity } from '../free/entities.js';
import { fetchTrancoRank } from '../free/tranco.js';
import { fetchCruxHistory } from '../free/crux-history.js';
import { checkGrammar, languageVariant } from '../sidecars/languagetool.js';

const ent = (name: string, type = 'OTHER', salience = 0.1): PageEntity => ({ name, type, salience, wikipediaUrl: null });

describe('tech stack detection', () => {
  it('detects CMS, analytics, page builder and CDN from HTML and headers', () => {
    const found = detectTechFromResponse({
      html: `<meta name="generator" content="WordPress 6.6.1">
        <script src="https://www.googletagmanager.com/gtag/js?id=G-ABC123"></script>
        <script src="https://connect.facebook.net/en_US/fbevents.js"></script>
        <div class="elementor-section">`,
      headers: { Server: 'cloudflare' },
    });
    const names = found.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['WordPress', 'Google Analytics 4', 'Meta Pixel', 'Elementor', 'Cloudflare']));
    expect(found.find((f) => f.name === 'WordPress')?.evidence).toContain('generator');
  });

  it('infers WordPress from a WordPress plugin and detects Shopify', () => {
    expect(detectTechFromResponse({ html: '<div class="woocommerce">', headers: {} }).map((f) => f.name)).toContain('WordPress');
    expect(detectTechFromResponse({ html: '<link href="//cdn.shopify.com/s/x.css">', headers: {} }).map((f) => f.name)).toContain('Shopify');
    expect(detectTechFromResponse({ html: '<p>plain</p>', headers: {} })).toEqual([]);
  });
});

describe('entity gap', () => {
  it('lists entities most competitors cover that your page lacks', () => {
    const yours = [ent('tail lift'), ent('Melbourne', 'LOCATION')];
    const competitors = [
      [ent('tail lift'), ent('hydraulic pump'), ent('Dhollandia', 'ORGANIZATION'), ent('2026', 'DATE')],
      [ent('Tail Lift'), ent('hydraulic pump'), ent('warranty')],
      [ent('hydraulic pump'), ent('Dhollandia', 'ORGANIZATION')],
    ];
    const gap = computeEntityGap(yours, competitors);
    expect(gap.missing.map((m) => m.name)).toEqual(['hydraulic pump', 'Dhollandia']);
    expect(gap.missing[0]?.competitorPages).toBe(3);
    expect(gap.covered.map((c) => c.name.toLowerCase())).toContain('tail lift');
    // Dates are ignored; one-off entities (warranty) are not a gap.
    expect(gap.missing.some((m) => m.name === '2026' || m.name === 'warranty')).toBe(false);
  });
});

describe('free API clients (mocked)', () => {
  beforeEach(() => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
    process.env.MOCK_SIDECARS = 'true';
  });
  afterEach(() => {
    delete process.env.MOCK_FREE_PROVIDERS;
    delete process.env.MOCK_SIDECARS;
  });

  it('returns Tranco rank or null for sites outside the top 1M', async () => {
    expect((await fetchTrancoRank('https://www.example.com')).rank).toBe(48_210);
    expect((await fetchTrancoRank('aurextruckparts.com.au')).rank).toBeNull();
  });

  it('returns CrUX history series aligned with periods', async () => {
    const h = await fetchCruxHistory({ origin: 'https://www.example.com' });
    expect(h.available).toBe(true);
    expect(h.lcpMs).toHaveLength(h.periods.length);
  });

  it('checks grammar with the right English variant', async () => {
    expect(languageVariant('en', 'AU')).toBe('en-AU');
    expect(languageVariant('en', 'US')).toBe('en-US');
    expect(languageVariant('en', 'GB')).toBe('en-GB');
    const issues = await checkGrammar('We sell teh best tail lifts.', 'en-AU');
    expect(issues[0]).toMatchObject({ kind: 'spelling', suggestions: ['the'] });
  });
});
