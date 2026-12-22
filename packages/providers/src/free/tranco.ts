import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import { normalizeDomain } from '../normalize.js';

/**
 * Tranco: research-grade domain popularity ranking (the API also returns ranks beyond 1M) (aggregated from several traffic
 * lists over 30 days, hard to manipulate). Free public API, no key; be gentle (~1 req/s).
 * Used as a popularity signal next to OpenPageRank. null = not ranked at all.
 */
const TrancoResponseSchema = z.object({
  ranks: z.array(z.object({ date: z.string(), rank: z.number().int().positive() })).default([]),
});

export interface TrancoRank {
  domain: string;
  rank: number | null;
  date: string | null;
  /** Rank 30 days earlier, when available (lower = more popular). */
  rank30dAgo: number | null;
}

let lastCall = 0;
async function pace() {
  const wait = 1_100 - (Date.now() - lastCall);
  if (wait > 0 && process.env.NODE_ENV !== 'test') await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
}

export async function fetchTrancoRank(rawDomain: string): Promise<TrancoRank> {
  const domain = normalizeDomain(rawDomain);
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return domain.includes('example')
      ? { domain, rank: 48_210, date: '2026-12-21', rank30dAgo: 51_002 }
      : { domain, rank: null, date: null, rank30dAgo: null };
  }
  await pace();
  const res = await fetchWithRetry(
    `https://tranco-list.eu/api/ranks/domain/${encodeURIComponent(domain)}`,
    { method: 'GET', headers: { Accept: 'application/json' } },
    { timeoutMs: 15_000, maxRetries: 1 }
  );
  const { ranks } = TrancoResponseSchema.parse(await res.json());
  const sorted = [...ranks].sort((a, b) => b.date.localeCompare(a.date));
  const latest = sorted[0];
  const older = sorted.find((r) => latest && Date.parse(latest.date) - Date.parse(r.date) >= 29 * 86_400_000);
  return { domain, rank: latest?.rank ?? null, date: latest?.date ?? null, rank30dAgo: older?.rank ?? null };
}
