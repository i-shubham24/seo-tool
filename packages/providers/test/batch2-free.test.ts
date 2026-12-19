import { afterEach, describe, expect, it } from 'vitest';
import {
  diffSeoContracts,
  inspectGscUrl,
  normalizeUrlInspectionResponse,
} from '../src/free/index.js';

const ORIGINAL_MOCK = process.env.MOCK_FREE_PROVIDERS;

afterEach(() => {
  if (ORIGINAL_MOCK === undefined) delete process.env.MOCK_FREE_PROVIDERS;
  else process.env.MOCK_FREE_PROVIDERS = ORIGINAL_MOCK;
});

describe('Batch 2 free adapters', () => {
  it('normalizes GSC URL Inspection responses and supports mock mode', async () => {
    const parsed = normalizeUrlInspectionResponse(
      {
        inspectionResult: {
          indexStatusResult: {
            verdict: 'NEUTRAL',
            coverageState: 'Crawled - currently not indexed',
            indexingState: 'INDEXING_ALLOWED',
            pageFetchState: 'SUCCESSFUL',
            googleCanonical: 'https://aurextruckparts.com.au/shop',
            userCanonical: 'https://www.aurextruckparts.com.au/shop',
          },
          mobileUsabilityResult: { verdict: 'PASS' },
          richResultsResult: { verdict: 'PASS' },
        },
      },
      'https://www.aurextruckparts.com.au/shop'
    );

    expect(parsed.verdict).toBe('NEUTRAL');
    expect(parsed.coverageState).toBe('Crawled - currently not indexed');
    expect(parsed.mobileUsabilityVerdict).toBe('PASS');

    process.env.MOCK_FREE_PROVIDERS = 'true';
    const mocked = await inspectGscUrl({
      gscPropertyUri: 'sc-domain:aurextruckparts.com.au',
      inspectionUrl: 'https://www.aurextruckparts.com.au/',
    });
    expect(mocked.verdict).toBe('PASS');
  });

  it('detects critical noindex, dropped schema, canonical shifts, and content drops', () => {
    const findings = diffSeoContracts(
      {
        url: 'https://www.aurextruckparts.com.au/shop/trailer-parts',
        httpStatus: 200,
        title: 'Trailer Parts Australia',
        metaDescription: 'Commercial trailer parts shipped daily.',
        canonicalUrl: 'https://www.aurextruckparts.com.au/shop/trailer-parts',
        robotsMeta: 'index, follow',
        h1Texts: ['Trailer Parts'],
        jsonLdTypes: ['BreadcrumbList', 'Organization', 'Product'],
        wordCount: 650,
      },
      {
        url: 'https://www.aurextruckparts.com.au/shop/trailer-parts',
        httpStatus: 200,
        title: 'Trailer Parts AU',
        metaDescription: null,
        canonicalUrl: null,
        robotsMeta: 'noindex, nofollow',
        h1Texts: [],
        jsonLdTypes: ['Organization'],
        wordCount: 300,
      }
    );

    const fields = findings.map((f) => f.field);
    expect(fields).toContain('robotsMeta');
    expect(fields).toContain('canonicalUrl');
    expect(fields).toContain('title');
    expect(fields).toContain('metaDescription');
    expect(fields).toContain('jsonLdTypes');
    expect(fields).toContain('h1Texts');
    expect(fields).toContain('wordCount');
    expect(findings.find((f) => f.field === 'robotsMeta')?.severity).toBe('critical');
    expect(findings.find((f) => f.field === 'canonicalUrl')?.severity).toBe('critical');
  });
});
