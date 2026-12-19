import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import { normalizeKeyword } from '../normalize.js';
import {
  isOpenSerpCircuitOpen,
  searchOpenSerpGoogle,
  type CircuitBreakerStore,
} from '../sidecars/openserp.js';

export const KeywordModifierTypeSchema = z.enum([
  'base',
  'question',
  'comparison',
  'commercial',
  'local',
  'alpha',
  'serp_related',
]);
export type KeywordModifierType = z.infer<typeof KeywordModifierTypeSchema>;

export const KeywordIntentSchema = z.enum([
  'informational',
  'commercial_investigation',
  'transactional',
  'local',
  'navigational',
]);
export type KeywordIntent = z.infer<typeof KeywordIntentSchema>;

export const FreeKeywordIdeaSchema = z.object({
  keyword: z.string().min(1),
  normalizedKeyword: z.string().min(1),
  modifierType: KeywordModifierTypeSchema,
  intent: KeywordIntentSchema,
  source: z.enum(['google_suggest', 'openserp_related']),
  relevanceScore: z.number().int().min(0).max(100),
});
export type FreeKeywordIdea = z.infer<typeof FreeKeywordIdeaSchema>;

export const FreeKeywordExpansionRequestSchema = z.object({
  seedKeyword: z.string().trim().min(1).max(200),
  country: z.string().trim().length(2).default('US'),
  language: z.string().trim().min(2).max(10).default('en'),
  includeAlphabet: z.boolean().default(true),
  includeOpenSerpRelated: z.boolean().default(true),
  maxResults: z.number().int().min(10).max(250).default(100),
});
export type FreeKeywordExpansionRequest = z.infer<
  typeof FreeKeywordExpansionRequestSchema
>;

export const GoogleSuggestPayloadSchema = z
  .array(z.unknown())
  .min(2)
  .transform((arr) => {
    const suggestions = z.array(z.string()).parse(arr[1] ?? []);
    return suggestions;
  });

const QUESTION_PREFIXES = [
  'how',
  'what',
  'why',
  'where',
  'when',
  'which',
  'can',
  'does',
  'is',
] as const;

const COMMERCIAL_MODIFIERS = [
  'best',
  'vs',
  'alternative',
  'pricing',
  'cost',
  'reviews',
  'near me',
  'for',
] as const;

const ALPHA_SUFFIXES = [
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'l', 'm', 'n', 'o', 'p', 'r', 's', 't', 'w',
] as const;

interface SeedQueryVariant {
  query: string;
  modifierType: KeywordModifierType;
}

export function buildSeedVariations(
  seed: string,
  includeAlphabet: boolean
): SeedQueryVariant[] {
  const clean = normalizeKeyword(seed);
  if (!clean) return [];

  const variants: SeedQueryVariant[] = [{ query: clean, modifierType: 'base' }];

  for (const prefix of QUESTION_PREFIXES) {
    variants.push({ query: `${prefix} ${clean}`, modifierType: 'question' });
  }

  for (const mod of COMMERCIAL_MODIFIERS) {
    if (mod === 'vs' || mod === 'alternative') {
      variants.push({ query: `${clean} ${mod}`, modifierType: 'comparison' });
    } else if (mod === 'near me') {
      variants.push({ query: `${clean} near me`, modifierType: 'local' });
    } else if (mod === 'best') {
      variants.push({ query: `best ${clean}`, modifierType: 'commercial' });
    } else {
      variants.push({ query: `${clean} ${mod}`, modifierType: 'commercial' });
    }
  }

  if (includeAlphabet) {
    for (const letter of ALPHA_SUFFIXES) {
      variants.push({ query: `${clean} ${letter}`, modifierType: 'alpha' });
    }
  }

  return variants;
}

export function classifyKeywordIntentAndModifier(
  keyword: string,
  fallbackModifier: KeywordModifierType
): { modifierType: KeywordModifierType; intent: KeywordIntent } {
  const lower = normalizeKeyword(keyword);

  // Refine modifierType cleanly from query text
  let modifierType: KeywordModifierType = fallbackModifier;
  if (/\b(vs|versus|alternative|alternatives|compare|comparison)\b/.test(lower)) {
    modifierType = 'comparison';
  } else if (/\b(near me|nearby|in [a-z]+)\b/.test(lower)) {
    modifierType = 'local';
  } else if (/^(how|what|why|where|when|which|who|can|does|is|should)\b/.test(lower)) {
    modifierType = 'question';
  } else if (
    /\b(best|top|price|pricing|cost|buy|quote|hire|agency|service|services|software|tool|tools|review|reviews)\b/.test(
      lower
    )
  ) {
    modifierType = 'commercial';
  }

  // Classify search intent
  let intent: KeywordIntent = 'informational';
  if (/\b(near me|nearby|local|dentist in|clinic in|agency in)\b/.test(lower)) {
    intent = 'local';
  } else if (/^(how|what|why|where|when|which|who|can|does|is|should)\b/.test(lower)) {
    intent = 'informational';
  } else if (/\b(vs|versus|alternative|alternatives|best|top|compare|comparison|review|reviews)\b/.test(lower)) {
    intent = 'commercial_investigation';
  } else if (/\b(buy|price|pricing|cost|quote|book|schedule|hire|order|service|services|packages)\b/.test(lower)) {
    intent = 'transactional';
  }

  return { modifierType, intent };
}

export function parseGoogleSuggestPayload(raw: unknown): string[] {
  return GoogleSuggestPayloadSchema.parse(raw);
}

function buildMockSuggestions(seed: string, includeAlphabet: boolean): FreeKeywordIdea[] {
  const clean = normalizeKeyword(seed);
  const candidates: Array<{ kw: string; mod: KeywordModifierType; score: number }> = [
    { kw: clean, mod: 'base', score: 100 },
    { kw: `best ${clean}`, mod: 'commercial', score: 94 },
    { kw: `${clean} pricing`, mod: 'commercial', score: 92 },
    { kw: `${clean} cost`, mod: 'commercial', score: 90 },
    { kw: `${clean} near me`, mod: 'local', score: 89 },
    { kw: `${clean} services`, mod: 'commercial', score: 88 },
    { kw: `${clean} vs competitors`, mod: 'comparison', score: 86 },
    { kw: `${clean} alternative`, mod: 'comparison', score: 85 },
    { kw: `how does ${clean} work`, mod: 'question', score: 84 },
    { kw: `what is included in ${clean}`, mod: 'question', score: 83 },
    { kw: `how much does ${clean} cost`, mod: 'question', score: 82 },
    { kw: `why invest in ${clean}`, mod: 'question', score: 80 },
    { kw: `when to schedule ${clean}`, mod: 'question', score: 78 },
    { kw: `${clean} for small business`, mod: 'commercial', score: 77 },
    { kw: `${clean} checklist`, mod: 'base', score: 76 },
    { kw: `${clean} comparison guide`, mod: 'comparison', score: 75 },
    { kw: `${clean} reviews`, mod: 'commercial', score: 74 },
  ];

  if (includeAlphabet) {
    const alphaSamples = [
      `${clean} benefits`,
      `${clean} comparison`,
      `${clean} examples`,
      `${clean} guide`,
      `${clean} packages`,
      `${clean} timeline`,
    ];
    alphaSamples.forEach((kw, idx) => {
      candidates.push({ kw, mod: 'alpha', score: 72 - idx });
    });
  }

  return candidates.map((c) => {
    const normalized = normalizeKeyword(c.kw);
    const { modifierType, intent } = classifyKeywordIntentAndModifier(c.kw, c.mod);
    return FreeKeywordIdeaSchema.parse({
      keyword: c.kw,
      normalizedKeyword: normalized,
      modifierType,
      intent,
      source: 'google_suggest',
      relevanceScore: c.score,
    });
  });
}

async function fetchSingleSuggest(params: {
  query: string;
  country: string;
  language: string;
}): Promise<string[]> {
  const url =
    `https://suggestqueries.google.com/complete/search` +
    `?client=firefox&hl=${encodeURIComponent(params.language)}` +
    `&gl=${encodeURIComponent(params.country)}` +
    `&q=${encodeURIComponent(params.query)}`;

  const res = await fetchWithRetry(
    url,
    {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; SEOAgencyPlatform/2.0)',
      },
    },
    { timeoutMs: 8_000, maxRetries: 1 }
  );

  if (!res.ok) {
    throw new Error(`Google Suggest HTTP ${res.status}`);
  }
  const raw = (await res.json()) as unknown;
  return parseGoogleSuggestPayload(raw);
}

/**
 * Expands a seed keyword using $0 Google Suggest fan-out (+ optional OpenSERP related terms),
 * validated with Zod and deterministically deduplicated.
 */
export async function expandFreeKeywordIdeas(
  rawInput: FreeKeywordExpansionRequest & {
    circuitStore?: CircuitBreakerStore;
  }
): Promise<FreeKeywordIdea[]> {
  const input = FreeKeywordExpansionRequestSchema.parse(rawInput);

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return buildMockSuggestions(input.seedKeyword, input.includeAlphabet).slice(
      0,
      input.maxResults
    );
  }

  const variants = buildSeedVariations(input.seedKeyword, input.includeAlphabet);
  const deduped = new Map<string, FreeKeywordIdea>();
  const concurrency = 4;

  for (let i = 0; i < variants.length; i += concurrency) {
    const batch = variants.slice(i, i + concurrency);
    const settled = await Promise.allSettled(
      batch.map(async (variant) => {
        const list = await fetchSingleSuggest({
          query: variant.query,
          country: input.country,
          language: input.language,
        });
        return { variant, list };
      })
    );

    for (const outcome of settled) {
      if (outcome.status !== 'fulfilled') continue;
      const { variant, list } = outcome.value;
      list.forEach((rawSuggestion, idx) => {
        const normalized = normalizeKeyword(rawSuggestion);
        if (!normalized || deduped.has(normalized)) return;

        const { modifierType, intent } = classifyKeywordIntentAndModifier(
          rawSuggestion,
          variant.modifierType
        );
        const baseScore =
          variant.modifierType === 'base'
            ? 98
            : variant.modifierType === 'question' ||
                variant.modifierType === 'commercial' ||
                variant.modifierType === 'comparison'
              ? 88
              : 74;
        const relevanceScore = Math.max(20, baseScore - idx * 3);

        deduped.set(
          normalized,
          FreeKeywordIdeaSchema.parse({
            keyword: rawSuggestion.trim(),
            normalizedKeyword: normalized,
            modifierType,
            intent,
            source: 'google_suggest',
            relevanceScore,
          })
        );
      });
    }

    if (deduped.size >= input.maxResults) break;
    if (process.env.NODE_ENV !== 'test' && i + concurrency < variants.length) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  // Optional SERP Related Signals via OpenSERP ($0 sidecar) when available
  if (
    input.includeOpenSerpRelated &&
    deduped.size < input.maxResults &&
    !(await isOpenSerpCircuitOpen(rawInput.circuitStore))
  ) {
    try {
      const serp = await searchOpenSerpGoogle({
        query: input.seedKeyword,
        depth: 10,
        country: input.country,
        language: input.language,
        circuitStore: rawInput.circuitStore,
      });

      for (const item of serp.slice(0, 10)) {
        const cleanTitle = item.title
          .split(/[|\-–—:]/)[0]
          ?.trim()
          .slice(0, 80);
        if (!cleanTitle) continue;
        const normalized = normalizeKeyword(cleanTitle);
        if (!normalized || normalized.split(' ').length < 2 || deduped.has(normalized)) {
          continue;
        }
        const { intent } = classifyKeywordIntentAndModifier(
          cleanTitle,
          'serp_related'
        );
        deduped.set(
          normalized,
          FreeKeywordIdeaSchema.parse({
            keyword: cleanTitle,
            normalizedKeyword: normalized,
            modifierType: 'serp_related',
            intent,
            source: 'openserp_related',
            relevanceScore: 70,
          })
        );
      }
    } catch {
      // Non-fatal: OpenSERP may be offline in local dev; Google Suggest results still return cleanly
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => b.relevanceScore - a.relevanceScore)
    .slice(0, input.maxResults);
}
