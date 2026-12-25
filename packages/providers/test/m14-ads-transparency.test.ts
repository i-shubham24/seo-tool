import { describe, expect, it } from 'vitest';
import {
  buildAdsTransparencyUrl,
  inspectCompetitorAds,
  parseAdsTransparencyText,
} from '../src/free/ads-transparency.js';

describe('M14 Competitor Ad & Creative Spy', () => {
  it('builds Google Ads Transparency Center URLs cleanly', () => {
    expect(buildAdsTransparencyUrl('https://www.maxiparts.com.au/shop', 'au')).toBe(
      'https://adstransparency.google.com/?region=AU&domain=maxiparts.com.au'
    );
  });

  it('parses ad formats and creative copy from rendered transparency text', () => {
    const parsed = parseAdsTransparencyText(
      'maxiparts.com.au',
      `MaxiPARTS Operations Pty Ltd
       Verified advertiser
       12 ads
       Search ads
       Shopping
       Heavy Duty Truck Parts & Fleet Supplies Australia Wide
       Brake Chambers, Drum Kits & LED Trailer Lighting In Stock`
    );
    expect(parsed.status).toBe('active');
    expect(parsed.advertiserName).toContain('MaxiPARTS');
    expect(parsed.formatsDetected).toContain('Search');
    expect(parsed.formatsDetected).toContain('Shopping');
    expect(parsed.creatives.length).toBeGreaterThanOrEqual(2);
  });

  it('never invents ads from the Transparency Center page shell', () => {
    const shell = [
      '[Ads Transparency Centre](https://adstransparency.google.com/)',
      'Ads Transparency Center home page.',
      '[Ads Transparency Centre](https://adstransparency.google.com/)',
      '[About products](https://about.google.co.in/intl/en-GB/about/products)',
      'Ads Transparency Center home page.',
      'Search for an advertiser or website in Australia',
    ].join('\n');
    const parsed = parseAdsTransparencyText('maxiparts.com.au', shell);
    expect(parsed.status).toBe('unknown');
    expect(parsed.creatives).toHaveLength(0);
  });

  it('reports none_detected when the Center says there are no ads', () => {
    expect(parseAdsTransparencyText('x.com.au', "We didn't find any ads for this advertiser").status).toBe(
      'none_detected'
    );
  });

  it('returns structured active creatives in MOCK_FREE_PROVIDERS mode', async () => {
    const prev = process.env.MOCK_FREE_PROVIDERS;
    process.env.MOCK_FREE_PROVIDERS = 'true';
    try {
      const report = await inspectCompetitorAds({
        domain: 'maxiparts.com.au',
        country: 'AU',
      });
      expect(report.status).toBe('active');
      expect(report.creatives.length).toBeGreaterThan(0);
    } finally {
      process.env.MOCK_FREE_PROVIDERS = prev;
    }
  });
});
