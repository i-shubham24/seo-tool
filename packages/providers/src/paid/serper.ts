import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import serperFixture from '../../test/fixtures/serper-search.json' with { type: 'json' };
import serperMapsFixture from '../../test/fixtures/serper-maps.json' with { type: 'json' };

export const SerperRequestSchema = z.object({
  q: z.string().min(1),
  gl: z.string().length(2).default('us'),
  hl: z.string().min(2).max(10).default('en'),
  num: z.union([z.literal(10), z.literal(20)]).default(10),
  /** City-level location, e.g. "Melbourne, Victoria, Australia". */
  location: z.string().min(2).max(120).optional(),
  /** 1-based results page (10 results per page). */
  page: z.number().int().min(1).max(10).optional(),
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
  location?: string;
  page?: number;
}): Promise<SerperOrganicItem[]> {
  const payload = SerperRequestSchema.parse({
    q: params.q,
    gl: (params.gl ?? 'us').toLowerCase(),
    hl: (params.hl ?? 'en').toLowerCase(),
    num: params.num ?? 10,
    ...(params.location ? { location: params.location } : {}),
    ...(params.page && params.page > 1 ? { page: params.page } : {}),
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

// ---------------------------------------------------------------------------
// Google Maps results (local pack / map grid). 3 credits per call (verified Dec 2026).
// ---------------------------------------------------------------------------

export const SERPER_MAPS_CREDITS = 3;

export const SerperMapsRequestSchema = z.object({
  q: z.string().min(1).max(200),
  /** "@lat,lng,zoomz", e.g. "@-37.8136,144.9631,14z". */
  ll: z
    .string()
    .regex(/^@-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?,\d{1,2}(\.\d+)?z$/)
    .optional(),
  gl: z.string().length(2).default('us'),
  hl: z.string().min(2).max(10).default('en'),
});

export const SerperPlaceSchema = z
  .object({
    position: z.number().int().positive(),
    title: z.string(),
    address: z.string().optional(),
    latitude: z.number().optional(),
    longitude: z.number().optional(),
    rating: z.number().nullable().optional(),
    ratingCount: z.number().nullable().optional(),
    type: z.string().optional(),
    website: z.string().optional(),
    cid: z.string().optional(),
    placeId: z.string().optional(),
  })
  .passthrough();

export const SerperMapsResponseSchema = z.object({
  ll: z.string().optional(),
  places: z.array(SerperPlaceSchema).default([]),
  credits: z.number().optional(),
});

export type SerperPlace = z.infer<typeof SerperPlaceSchema>;

export async function searchSerperMaps(params: {
  q: string;
  lat?: number;
  lng?: number;
  zoom?: number;
  gl?: string;
  hl?: string;
}): Promise<{ places: SerperPlace[]; credits: number }> {
  const ll =
    params.lat !== undefined && params.lng !== undefined
      ? `@${params.lat.toFixed(6)},${params.lng.toFixed(6)},${params.zoom ?? 14}z`
      : undefined;
  const payload = SerperMapsRequestSchema.parse({
    q: params.q,
    ...(ll ? { ll } : {}),
    gl: (params.gl ?? 'us').toLowerCase(),
    hl: (params.hl ?? 'en').toLowerCase(),
  });

  if (process.env.MOCK_PAID_PROVIDERS === 'true') {
    const parsed = SerperMapsResponseSchema.parse(serperMapsFixture);
    return { places: parsed.places, credits: parsed.credits ?? SERPER_MAPS_CREDITS };
  }

  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey) throw new Error('SERPER_API_KEY is not set');

  const res = await fetchWithRetry('https://google.serper.dev/maps', {
    method: 'POST',
    headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const parsed = SerperMapsResponseSchema.parse(await res.json());
  return { places: parsed.places, credits: parsed.credits ?? SERPER_MAPS_CREDITS };
}
