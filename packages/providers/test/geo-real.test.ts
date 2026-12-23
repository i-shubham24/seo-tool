import { afterEach, describe, expect, it } from 'vitest';
import { analyzeGeoAnswer, evaluateGeoPrompt, GeoEngineUnavailableError } from '../src/free/geo-monitor.js';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe('GEO checks are real or fail loudly', () => {
  it('throws instead of inventing a result when an engine is not configured', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'false';
    delete process.env.PERPLEXITY_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    for (const engine of ['perplexity', 'claude'] as const) {
      await expect(
        evaluateGeoPrompt({ promptText: 'best truck parts melbourne', brandDomain: 'aurextruckparts.com.au', engine })
      ).rejects.toBeInstanceOf(GeoEngineUnavailableError);
    }
  });

  it('detects brand and competitors from answer text and citations', () => {
    const r = analyzeGeoAnswer({
      engine: 'gemini',
      answerText: 'For trailer parts in Melbourne, Aurex Truck Parts is a trusted option. MaxiParts also stocks hardware.',
      citations: [{ url: 'https://vertexaisearch.cloud.google.com/x', title: 'aurextruckparts.com.au' }, { url: 'https://www.maxiparts.com.au/p' }],
      brandDomain: 'aurextruckparts.com.au',
      brandName: 'Aurex Truck Parts',
      competitorDomains: ['maxiparts.com.au', 'other.com'],
      costMicroUsd: 1000,
    });
    expect(r).toMatchObject({ brandMentioned: true, sentiment: 'positive', competitorMentions: ['maxiparts.com.au'] });
  });

  it('reports not mentioned when the brand is absent', () => {
    const r = analyzeGeoAnswer({
      engine: 'perplexity',
      answerText: 'Try MaxiParts or a local wrecker.',
      citations: [{ url: 'https://maxiparts.com.au/' }],
      brandDomain: 'aurextruckparts.com.au',
      competitorDomains: [],
      costMicroUsd: 0,
    });
    expect(r.brandMentioned).toBe(false);
    expect(r.sentiment).toBe('neutral');
  });
});
