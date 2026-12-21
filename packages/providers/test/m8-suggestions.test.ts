import { describe, expect, it } from 'vitest';
import { buildInternalLinkSuggestions } from '../src/free/index.js';

describe('M8 Internal Link Placement Finder', () => {
  it('pairs high-authority donor pages with striking-distance targets', () => {
    const out = buildInternalLinkSuggestions([
      {
        page: 'https://www.aurextruckparts.com.au/',
        clicks: 45,
        impressions: 1200,
        avgPosition: 2.8,
        topQuery: 'aurex truck parts',
      },
      {
        page: 'https://www.aurextruckparts.com.au/shop',
        clicks: 25,
        impressions: 900,
        avgPosition: 6.2,
        topQuery: 'truck body hardware',
      },
      {
        page: 'https://www.aurextruckparts.com.au/shop/tail-lifts',
        clicks: 4,
        impressions: 340,
        avgPosition: 14.5,
        topQuery: 'truck tail lifts',
      },
    ]);

    expect(out.length).toBeGreaterThanOrEqual(2);
    expect(out.every((s) => s.sourceUrl !== s.targetUrl)).toBe(true);
    expect(
      out.some(
        (s) =>
          s.sourceUrl === 'https://www.aurextruckparts.com.au/' &&
          s.targetUrl === 'https://www.aurextruckparts.com.au/shop/tail-lifts' &&
          s.anchorText === 'truck tail lifts'
      )
    ).toBe(true);
  });
});
