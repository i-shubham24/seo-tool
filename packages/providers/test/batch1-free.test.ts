import { afterEach, describe, expect, it } from 'vitest';
import {
  buildJsonLdEntitySnippet,
  fetchCruxFieldReport,
  normalizeCruxResponse,
  searchWikidataEntities,
  submitIndexNowUrls,
} from '../src/free/index.js';

const ORIGINAL_MOCK = process.env.MOCK_FREE_PROVIDERS;

afterEach(() => {
  if (ORIGINAL_MOCK === undefined) {
    delete process.env.MOCK_FREE_PROVIDERS;
  } else {
    process.env.MOCK_FREE_PROVIDERS = ORIGINAL_MOCK;
  }
});

describe('Batch 1 free SEO adapters', () => {
  it('validates IndexNow host scope and submits in mock mode', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';

    const result = await submitIndexNowUrls({
      host: 'aurextruckparts.com.au',
      key: 'abc1234567890xyz',
      urlList: [
        'https://www.aurextruckparts.com.au/',
        'https://www.aurextruckparts.com.au/shop/trailer-parts',
        'https://evil.example/not-same-host',
      ],
    });

    expect(result.accepted).toBe(true);
    expect(result.submittedCount).toBe(2);
    expect(result.statusCode).toBe(202);
  });

  it('rejects IndexNow submissions pointing to mismatched or private hosts', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';

    await expect(
      submitIndexNowUrls({
        host: 'localhost',
        key: 'abc1234567890xyz',
        urlList: ['http://localhost/admin'],
      })
    ).rejects.toThrow();

    await expect(
      submitIndexNowUrls({
        host: 'aurextruckparts.com.au',
        key: 'abc1234567890xyz',
        urlList: ['https://other.example/page'],
      })
    ).rejects.toThrow(/No URLs matched/);
  });

  it('normalizes Google CrUX field CWV payloads accurately', async () => {
    const normalized = normalizeCruxResponse(
      {
        record: {
          key: { origin: 'https://aurextruckparts.com.au', formFactor: 'PHONE' },
          collectionPeriod: {
            firstDate: { year: 2026, month: 11, day: 18 },
            lastDate: { year: 2026, month: 12, day: 15 },
          },
          metrics: {
            largest_contentful_paint: {
              percentiles: { p75: 2350 },
              histogram: [{ density: 0.78 }, { density: 0.14 }, { density: 0.08 }],
            },
            interaction_to_next_paint: {
              percentiles: { p75: 260 },
              histogram: [{ density: 0.62 }, { density: 0.28 }, { density: 0.1 }],
            },
            cumulative_layout_shift: {
              percentiles: { p75: '0.05' },
              histogram: [{ density: 0.91 }, { density: 0.06 }, { density: 0.03 }],
            },
          },
        },
      },
      'https://aurextruckparts.com.au',
      'PHONE'
    );

    expect(normalized.available).toBe(true);
    expect(normalized.collectionStart).toBe('2026-11-18');
    expect(normalized.lcpMs.rating).toBe('good');
    expect(normalized.inpMs.rating).toBe('needs-improvement');
    expect(normalized.cls.p75).toBe(0.05);
    expect(normalized.cls.histogram?.goodPct).toBe(91);

    process.env.MOCK_FREE_PROVIDERS = 'true';
    const mocked = await fetchCruxFieldReport('https://www.aurextruckparts.com.au/shop');
    expect(mocked.target).toBe('https://www.aurextruckparts.com.au');
    expect(mocked.available).toBe(true);
  });

  it('searches Wikidata entities and builds JSON-LD sameAs snippet', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
    const entities = await searchWikidataEntities('Truck');
    expect(entities.length).toBeGreaterThan(0);
    expect(entities[0]?.wikidataUrl).toContain('wikidata.org');

    const snippet = buildJsonLdEntitySnippet(
      'Aurex Truck Parts',
      entities,
      'https://www.aurextruckparts.com.au'
    );
    expect(snippet['@type']).toBe('Organization');
    expect(Array.isArray(snippet.sameAs)).toBe(true);
  });
});
