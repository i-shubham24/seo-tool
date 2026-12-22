import { z } from 'zod';
import { fetchWithRetry, ProviderHttpError } from '../http.js';

/**
 * Google Cloud Natural Language entity analysis. Free tier: 5,000 units/month
 * (1 unit = 1,000 characters). We cap each page at 8,000 characters = 8 units.
 * Key: GOOGLE_NL_API_KEY, falling back to PAGESPEED_API_KEY (the Cloud Natural
 * Language API must be enabled on that key's Google Cloud project).
 */
export class NaturalLanguageUnavailableError extends Error {}

const EntitiesResponseSchema = z.object({
  entities: z
    .array(
      z
        .object({
          name: z.string(),
          type: z.string().default('OTHER'),
          salience: z.number().default(0),
          metadata: z.record(z.string()).optional(),
        })
        .passthrough()
    )
    .default([]),
});

export interface PageEntity {
  name: string;
  type: string;
  salience: number;
  wikipediaUrl: string | null;
}

export const MAX_NL_CHARS = 8_000;

export async function analyzeEntities(text: string): Promise<PageEntity[]> {
  const content = text.replace(/\s+/g, ' ').trim().slice(0, MAX_NL_CHARS);
  if (!content) return [];
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    const words = [...new Set(content.toLowerCase().match(/[a-z]{5,}/g) ?? [])].slice(0, 8);
    return words.map((w, i) => ({ name: w, type: 'OTHER', salience: 1 / (i + 2), wikipediaUrl: null }));
  }
  const key = (process.env.GOOGLE_NL_API_KEY || process.env.PAGESPEED_API_KEY || '').trim();
  if (!key) throw new NaturalLanguageUnavailableError('GOOGLE_NL_API_KEY is not set');
  try {
    const res = await fetchWithRetry(
      `https://language.googleapis.com/v1/documents:analyzeEntities?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document: { type: 'PLAIN_TEXT', content }, encodingType: 'UTF8' }),
      },
      { timeoutMs: 20_000, maxRetries: 1 }
    );
    return EntitiesResponseSchema.parse(await res.json()).entities.map((e) => ({
      name: e.name,
      type: e.type,
      salience: e.salience,
      wikipediaUrl: e.metadata?.wikipedia_url ?? null,
    }));
  } catch (err) {
    if (err instanceof ProviderHttpError && (err.status === 403 || err.status === 401)) {
      throw new NaturalLanguageUnavailableError(
        'The Cloud Natural Language API is not enabled for this API key. Enable it in Google Cloud (APIs & Services → Library) or set GOOGLE_NL_API_KEY.'
      );
    }
    throw err;
  }
}

export interface EntityGapItem {
  name: string;
  type: string;
  /** How many competitor pages mention it. */
  competitorPages: number;
  avgSalience: number;
  wikipediaUrl: string | null;
}

const IGNORED_TYPES = new Set(['NUMBER', 'PRICE', 'DATE', 'PHONE_NUMBER', 'ADDRESS']);
const key = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Entities that at least `minPages` competitor pages mention but your page doesn't:
 * topics Google likely expects for this query.
 */
export function computeEntityGap(
  yours: PageEntity[],
  competitors: PageEntity[][],
  minPages = 2
): { missing: EntityGapItem[]; covered: EntityGapItem[] } {
  const mine = new Set(yours.map((e) => key(e.name)));
  const agg = new Map<string, { name: string; type: string; pages: number; sal: number; wiki: string | null }>();
  for (const page of competitors) {
    const seen = new Set<string>();
    for (const e of page) {
      const k = key(e.name);
      if (!k || k.length < 3 || IGNORED_TYPES.has(e.type) || seen.has(k)) continue;
      seen.add(k);
      const a = agg.get(k) ?? { name: e.name, type: e.type, pages: 0, sal: 0, wiki: e.wikipediaUrl };
      a.pages += 1;
      a.sal += e.salience;
      agg.set(k, a);
    }
  }
  const items = [...agg.entries()]
    .filter(([, a]) => a.pages >= Math.min(minPages, competitors.length))
    .map(([k, a]) => ({
      k,
      item: {
        name: a.name,
        type: a.type,
        competitorPages: a.pages,
        avgSalience: Number((a.sal / a.pages).toFixed(4)),
        wikipediaUrl: a.wiki,
      },
    }))
    .sort((x, y) => y.item.competitorPages - x.item.competitorPages || y.item.avgSalience - x.item.avgSalience);
  return {
    missing: items.filter((i) => !mine.has(i.k)).map((i) => i.item).slice(0, 30),
    covered: items.filter((i) => mine.has(i.k)).map((i) => i.item).slice(0, 30),
  };
}
