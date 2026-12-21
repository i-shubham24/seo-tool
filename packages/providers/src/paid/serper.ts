import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import serperFixture from '../../test/fixtures/serper-search.json' with { type: 'json' };

export const SerperRequestSchema = z.object({
  q: z.string().min(1),
  gl: z.string().length(2).default('us'),
  hl: z.string().min(2).max(10).default('en'),
  num: z.union([z.literal(10), z.literal(20)]).default(10),
});

export const SerperResponseSchema = z.object({
  organic: z
    .array(
      z.object({
        position: z.number().int().positive(),
        link: z.string().url(),
        title: z.string(),
        snippet: z.string().optional().default(''),
        sitelinks: z
          .array(z.object({ title: z.string(), link: z.string().optional() }))
          .optional()
          .default([]),
      })
    )
    .default([]),
  answerBox: z
    .object({
      title: z.string().optional(),
      link: z.string().optional(),
      snippet: z.string().optional(),
      answer: z.string().optional(),
    })
    .optional(),
  peopleAlsoAsk: z
    .array(
      z.object({
        question: z.string(),
        link: z.string().optional(),
        title: z.string().optional(),
      })
    )
    .optional()
    .default([]),
  places: z
    .array(
      z.object({
        title: z.string().optional(),
        address: z.string().optional(),
        rating: z.number().optional(),
      })
    )
    .optional()
    .default([]),
  knowledgeGraph: z
    .object({
      title: z.string().optional(),
      type: z.string().optional(),
    })
    .optional(),
  // Present only when Google rendered an AI Overview for the query (0 extra credits).
  aiOverview: z
    .object({
      snippet: z.string().optional(),
      references: z
        .array(z.object({ link: z.string().optional(), title: z.string().optional() }))
        .optional()
        .default([]),
    })
    .passthrough()
    .optional(),
});

export type SerperOrganicItem = z.infer<typeof SerperResponseSchema>['organic'][number];

export interface SerperFeatureSummary {
  hasFeaturedSnippet: boolean;
  hasPaa: boolean;
  hasLocalPack: boolean;
  hasAiOverview: boolean;
  hasSitelinks: boolean;
  clientHasSitelinks: boolean;
  clientCitedInAiOverview: boolean;
  clientOwnsSnippet: boolean;
  competitorOwnerDomain: string | null;
  paaQuestions: string[];
}

function hostOf(link: string | undefined | null): string | null {
  if (!link) return null;
  try {
    return new URL(link).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function isClientHost(host: string | null, cleanClient: string | undefined): boolean {
  if (!host || !cleanClient) return false;
  return host === cleanClient || host.endsWith(`.${cleanClient}`);
}

export function extractSerpFeatures(
  rawParsed: z.infer<typeof SerperResponseSchema>,
  clientNormalizedDomain?: string
): SerperFeatureSummary {
  const ownerDomain = hostOf(rawParsed.answerBox?.link);
  const cleanClient = clientNormalizedDomain?.toLowerCase().replace(/^www\./, '');
  const clientOwnsSnippet = Boolean(cleanClient && ownerDomain && ownerDomain === cleanClient);

  const organicWithSitelinks = rawParsed.organic.filter((o) => (o.sitelinks?.length ?? 0) > 0);
  const clientHasSitelinks = organicWithSitelinks.some((o) =>
    isClientHost(hostOf(o.link), cleanClient)
  );
  const aiRefs = rawParsed.aiOverview?.references ?? [];
  const clientCitedInAiOverview = aiRefs.some((r) => isClientHost(hostOf(r.link), cleanClient));

  return {
    hasFeaturedSnippet: Boolean(rawParsed.answerBox),
    hasPaa: (rawParsed.peopleAlsoAsk?.length ?? 0) > 0,
    hasLocalPack: (rawParsed.places?.length ?? 0) > 0,
    // Only flag an AI Overview when Serper actually returned one — never infer it.
    hasAiOverview: Boolean(rawParsed.aiOverview),
    hasSitelinks: organicWithSitelinks.length > 0,
    clientHasSitelinks,
    clientCitedInAiOverview,
    clientOwnsSnippet,
    competitorOwnerDomain: !clientOwnsSnippet ? ownerDomain : null,
    paaQuestions: (rawParsed.peopleAlsoAsk ?? []).map((p) => p.question).slice(0, 6),
  };
}

export async function searchSerperWithFeatures(params: {
  q: string;
  gl?: string;
  hl?: string;
  num?: 10 | 20;
  clientNormalizedDomain?: string;
}): Promise<{
  organic: SerperOrganicItem[];
  features: SerperFeatureSummary;
}> {
  const payload = SerperRequestSchema.parse({
    q: params.q,
    gl: (params.gl ?? 'us').toLowerCase(),
    hl: (params.hl ?? 'en').toLowerCase(),
    num: params.num ?? 10,
  });

  if (process.env.MOCK_PAID_PROVIDERS === 'true') {
    const parsed = SerperResponseSchema.parse(serperFixture);
    return {
      organic: parsed.organic,
      features: extractSerpFeatures(parsed, params.clientNormalizedDomain),
    };
  }

  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey) {
    throw new Error('SERPER_API_KEY is not set');
  }

  const res = await fetchWithRetry('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const parsed = SerperResponseSchema.parse(await res.json());
  return {
    organic: parsed.organic,
    features: extractSerpFeatures(parsed, params.clientNormalizedDomain),
  };
}

export async function searchSerper(params: {
  q: string;
  gl?: string;
  hl?: string;
  num?: 10 | 20;
}): Promise<SerperOrganicItem[]> {
  const payload = SerperRequestSchema.parse({
    q: params.q,
    gl: (params.gl ?? 'us').toLowerCase(),
    hl: (params.hl ?? 'en').toLowerCase(),
    num: params.num ?? 10,
  });

  if (process.env.MOCK_PAID_PROVIDERS === 'true') {
    return SerperResponseSchema.parse(serperFixture).organic;
  }

  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey) {
    throw new Error('SERPER_API_KEY is not set');
  }

  const res = await fetchWithRetry('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  return SerperResponseSchema.parse(await res.json()).organic;
}
