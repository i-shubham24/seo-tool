import { afterEach, describe, expect, it } from 'vitest';
import {
  extractSerpFeatures,
  searchSerperWithFeatures,
  SerperResponseSchema,
} from '../src/paid/serper.js';

const ORIGINAL_MOCK = process.env.MOCK_PAID_PROVIDERS;

afterEach(() => {
  if (ORIGINAL_MOCK === undefined) delete process.env.MOCK_PAID_PROVIDERS;
  else process.env.MOCK_PAID_PROVIDERS = ORIGINAL_MOCK;
});

describe('M7 Pro Analytics — Serper SERP features extraction', () => {
  it('extracts Featured Snippet, PAA, Local Pack, and snippet ownership cleanly', () => {
    const parsed = SerperResponseSchema.parse({
      organic: [
        { position: 1, link: 'https://www.maxiparts.com.au/', title: 'MaxiPARTS' },
      ],
      answerBox: {
        title: 'Best Trailer Parts',
        link: 'https://www.maxiparts.com.au/guides',
        snippet: 'Guide...',
      },
      peopleAlsoAsk: [
        { question: 'Where to buy truck parts in Melbourne?' },
        { question: 'Are aftermarket trailer parts reliable?' },
      ],
      places: [{ title: 'Aurex Truck Parts', address: 'Melbourne VIC' }],
    });

    const competitorOwned = extractSerpFeatures(parsed, 'aurextruckparts.com.au');
    expect(competitorOwned.hasFeaturedSnippet).toBe(true);
    expect(competitorOwned.hasPaa).toBe(true);
    expect(competitorOwned.hasLocalPack).toBe(true);
    expect(competitorOwned.clientOwnsSnippet).toBe(false);
    expect(competitorOwned.competitorOwnerDomain).toBe('maxiparts.com.au');
    expect(competitorOwned.paaQuestions).toHaveLength(2);

    const clientOwned = extractSerpFeatures(parsed, 'maxiparts.com.au');
    expect(clientOwned.clientOwnsSnippet).toBe(true);
    expect(clientOwned.competitorOwnerDomain).toBeNull();
  });

  it('extracts sitelinks and real AI Overview citations, never guessing', () => {
    const parsed = SerperResponseSchema.parse({
      organic: [
        {
          position: 1,
          link: 'https://www.aurextruckparts.com.au/',
          title: 'Aurex',
          sitelinks: [{ title: 'Brakes', link: 'https://www.aurextruckparts.com.au/brakes' }],
        },
        { position: 2, link: 'https://www.maxiparts.com.au/', title: 'MaxiPARTS' },
      ],
      aiOverview: {
        snippet: 'Truck parts can be bought from...',
        references: [{ link: 'https://shop.aurextruckparts.com.au/guide', title: 'Guide' }],
      },
    });
    const f = extractSerpFeatures(parsed, 'aurextruckparts.com.au');
    expect(f.hasSitelinks).toBe(true);
    expect(f.clientHasSitelinks).toBe(true);
    expect(f.hasAiOverview).toBe(true);
    expect(f.clientCitedInAiOverview).toBe(true);

    const other = extractSerpFeatures(parsed, 'maxiparts.com.au');
    expect(other.clientHasSitelinks).toBe(false);
    expect(other.clientCitedInAiOverview).toBe(false);

    // Answer box + knowledge graph alone must NOT be reported as an AI Overview.
    const noAio = extractSerpFeatures(
      SerperResponseSchema.parse({
        organic: [],
        answerBox: { snippet: 'x' },
        knowledgeGraph: { title: 'y' },
      }),
      'aurextruckparts.com.au'
    );
    expect(noAio.hasAiOverview).toBe(false);
    expect(noAio.hasSitelinks).toBe(false);
  });

  it('supports MOCK_PAID_PROVIDERS mode without external calls', async () => {
    process.env.MOCK_PAID_PROVIDERS = 'true';
    const res = await searchSerperWithFeatures({
      q: 'truck parts melbourne',
      gl: 'au',
      clientNormalizedDomain: 'aurextruckparts.com.au',
    });
    expect(Array.isArray(res.organic)).toBe(true);
    expect(typeof res.features.hasFeaturedSnippet).toBe('boolean');
  });
});
