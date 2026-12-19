import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import { normalizeDomain } from '../normalize.js';
import oprFixture from './__fixtures__/openpagerank-response.json' with { type: 'json' };

export const OpenPageRankRequestSchema = z.object({
  domains: z.array(z.string().min(1)).min(1).max(100),
  include_history: z.boolean().default(true),
});

export const OpenPageRankItemSchema = z.object({
  domain: z.string(),
  found: z.boolean().optional(),
  open_page_rank: z.number().min(0).max(10).nullable(),
  rank: z.number().int().nullable().optional(),
  referring_domains: z.number().int().nullable().optional(),
  history: z
    .array(
      z
        .object({
          month: z.string().optional(),
          date: z.string().optional(),
          open_page_rank: z.number().nullable(),
          estimated: z.boolean().optional(),
        })
        .transform((h) => ({
          month: h.month ?? h.date ?? '',
          open_page_rank: h.open_page_rank,
          estimated: h.estimated,
        }))
    )
    .optional(),
});

export const OpenPageRankBulkResponseSchema = z
  .object({
    data: z.array(OpenPageRankItemSchema).optional(),
    results: z.array(OpenPageRankItemSchema).optional(),
  })
  .transform((val) => ({
    data: val.results ?? val.data ?? [],
  }));

export const OpenPageRankUsageResponseSchema = z.object({
  monthly_domain_limit: z.number().int().nonnegative().optional(),
  domains_used: z.number().int().nonnegative().optional(),
  remaining_domains: z.number().int().nonnegative().optional(),
  domains_remaining: z.number().int().nonnegative().optional(),
});

export type OpenPageRankItem = z.infer<typeof OpenPageRankItemSchema>;

export function chunkDomains(domains: string[], size = 100): string[][] {
  const unique = Array.from(
    new Set(domains.map(normalizeDomain).filter(Boolean))
  );
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }
  return chunks;
}

export async function checkOpenPageRankUsage(): Promise<
  z.infer<typeof OpenPageRankUsageResponseSchema>
> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return {
      monthly_domain_limit: 30000,
      domains_used: 12,
      remaining_domains: 29988,
    };
  }

  const apiKey = process.env.OPENPAGERANK_API_KEY;
  if (!apiKey) {
    throw new Error('OPENPAGERANK_API_KEY is not set');
  }

  const res = await fetchWithRetry(
    'https://openpagerank.keywordseverywhere.com/v1/usage',
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    }
  );

  return OpenPageRankUsageResponseSchema.parse(await res.json());
}

/**
 * Fetches OpenPageRank bulk domain authority scores (chunked to <=100 domains/POST).
 * Must execute only from the VPS static IPv4 in production.
 */
export async function fetchOpenPageRankBulk(
  domains: string[]
): Promise<OpenPageRankItem[]> {
  const chunks = chunkDomains(domains, 100);
  if (chunks.length === 0) return [];

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    const parsed = OpenPageRankBulkResponseSchema.parse(oprFixture);
    const requestedSet = new Set(chunks.flat());
    return parsed.data.filter((item) =>
      requestedSet.has(normalizeDomain(item.domain))
    );
  }

  const apiKey = process.env.OPENPAGERANK_API_KEY;
  if (!apiKey) {
    throw new Error('OPENPAGERANK_API_KEY is not set');
  }

  const results: OpenPageRankItem[] = [];
  for (const chunk of chunks) {
    const payload = OpenPageRankRequestSchema.parse({
      domains: chunk,
      include_history: true,
    });

    const res = await fetchWithRetry(
      'https://openpagerank.keywordseverywhere.com/v1/domains/bulk',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    const parsed = OpenPageRankBulkResponseSchema.parse(await res.json());
    results.push(...parsed.data);
  }

  return results;
}
