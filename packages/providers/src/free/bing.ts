import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import bingFixture from './__fixtures__/bing-link-counts.json' with { type: 'json' };

const BingLinkItemSchema = z.object({
  Url: z.string(),
  Count: z.number().int().nonnegative(),
});

export const BingLinkCountsResponseSchema = z.object({
  d: z.object({
    TotalPages: z.number().int().nonnegative().optional(),
    Results: z.array(BingLinkItemSchema).optional(),
    Links: z.array(BingLinkItemSchema).optional(),
  }),
});

export const BingNormalizedBacklinksSchema = z.object({
  referringDomainsCount: z.number().int().nonnegative(),
  totalLinksCount: z.number().int().nonnegative(),
  topReferrers: z.array(
    z.object({
      url: z.string(),
      count: z.number().int().nonnegative(),
    })
  ),
});

export type BingNormalizedBacklinks = z.infer<typeof BingNormalizedBacklinksSchema>;

export function normalizeBingLinkCounts(raw: unknown): BingNormalizedBacklinks {
  const parsed = BingLinkCountsResponseSchema.parse(raw);
  const rawItems = parsed.d.Results ?? parsed.d.Links ?? [];
  const sorted = [...rawItems]
    .sort((a, b) => b.Count - a.Count)
    .slice(0, 50);

  const totalLinksCount = rawItems.reduce((sum, r) => sum + r.Count, 0);

  return BingNormalizedBacklinksSchema.parse({
    referringDomainsCount: parsed.d.TotalPages ?? rawItems.length,
    totalLinksCount,
    topReferrers: sorted.map((r) => ({ url: r.Url, count: r.Count })),
  });
}

/**
 * Fetches Bing Webmaster link counts using OAuth Bearer token or API key.
 */
export async function fetchBingLinkCounts(params: {
  bingSiteUrl: string;
  credential: string;
  authMode?: 'bearer' | 'apikey';
}): Promise<BingNormalizedBacklinks> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return normalizeBingLinkCounts(bingFixture);
  }

  const encodedSite = encodeURIComponent(params.bingSiteUrl);
  const useApiKey = params.authMode === 'apikey';
  const url = useApiKey
    ? `https://ssl.bing.com/webmaster/api.svc/json/GetLinkCounts?siteUrl=${encodedSite}&page=0&apikey=${encodeURIComponent(
        params.credential
      )}`
    : `https://ssl.bing.com/webmaster/api.svc/json/GetLinkCounts?siteUrl=${encodedSite}&page=0`;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (!useApiKey) {
    headers.Authorization = `Bearer ${params.credential}`;
  }

  const res = await fetchWithRetry(url, { method: 'GET', headers });
  return normalizeBingLinkCounts(await res.json());
}
