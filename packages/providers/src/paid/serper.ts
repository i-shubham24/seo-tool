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
      })
    )
    .default([]),
});

export type SerperOrganicItem = z.infer<typeof SerperResponseSchema>['organic'][number];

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
