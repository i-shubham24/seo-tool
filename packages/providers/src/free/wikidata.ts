import { z } from 'zod';
import { fetchWithRetry } from '../http.js';

export const WikidataEntitySchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().nullable(),
  wikidataUrl: z.string().url(),
  wikipediaUrl: z.string().url().nullable(),
});

export type WikidataEntity = z.infer<typeof WikidataEntitySchema>;

const RawWikidataSearchSchema = z.object({
  search: z
    .array(
      z.object({
        id: z.string(),
        label: z.string().optional(),
        description: z.string().optional(),
        concepturi: z.string().optional(),
      })
    )
    .default([]),
});

const RawWikipediaSummarySchema = z.object({
  search: z
    .array(
      z.object({
        title: z.string(),
        snippet: z.string().optional(),
      })
    )
    .optional(),
});

/**
 * Free Wikidata + Wikipedia entity resolver ($0, no API key required).
 * Produces authoritative `sameAs` links and entity descriptions for JSON-LD schema & GEO.
 */
export async function searchWikidataEntities(
  query: string,
  options: { language?: string; limit?: number } = {}
): Promise<WikidataEntity[]> {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const language = (options.language ?? 'en').toLowerCase().slice(0, 5);
  const limit = Math.min(Math.max(options.limit ?? 6, 1), 10);

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return [
      WikidataEntitySchema.parse({
        id: 'Q185602',
        label: cleaned,
        description: 'Sample mocked Wikidata entity for semantic schema grounding.',
        wikidataUrl: 'https://www.wikidata.org/wiki/Q185602',
        wikipediaUrl: `https://${language}.wikipedia.org/wiki/${encodeURIComponent(cleaned.replace(/\s+/g, '_'))}`,
      }),
    ];
  }

  const wdUrl =
    `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&origin=*` +
    `&language=${encodeURIComponent(language)}&limit=${limit}&search=${encodeURIComponent(cleaned)}`;

  const wdRes = await fetchWithRetry(
    wdUrl,
    {
      method: 'GET',
      headers: {
        'User-Agent': 'SelfHostedSEOPlatform/1.0 (entity-schema-lookup)',
      },
    },
    { timeoutMs: 12_000, maxRetries: 1 }
  );

  const wdParsed = RawWikidataSearchSchema.parse(await wdRes.json());

  // Best-effort Wikipedia page match lookup to enrich `sameAs`
  const wpUrlMap = new Map<string, string>();
  try {
    const wpUrl =
      `https://${encodeURIComponent(language)}.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*` +
      `&srlimit=${limit}&srsearch=${encodeURIComponent(cleaned)}`;
    const wpRes = await fetchWithRetry(
      wpUrl,
      {
        method: 'GET',
        headers: {
          'User-Agent': 'SelfHostedSEOPlatform/1.0 (entity-schema-lookup)',
        },
      },
      { timeoutMs: 10_000, maxRetries: 1 }
    );
    const wpParsed = RawWikipediaSummarySchema.parse(await wpRes.json());
    for (const item of wpParsed.search ?? []) {
      wpUrlMap.set(
        item.title.toLowerCase(),
        `https://${language}.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`
      );
    }
  } catch {
    // Graceful degradation: Wikidata alone is still valuable for sameAs
  }

  return wdParsed.search.map((item) => {
    const label = item.label ?? item.id;
    return WikidataEntitySchema.parse({
      id: item.id,
      label,
      description: item.description ?? null,
      wikidataUrl: `https://www.wikidata.org/wiki/${encodeURIComponent(item.id)}`,
      wikipediaUrl: wpUrlMap.get(label.toLowerCase()) ?? null,
    });
  });
}

/**
 * Generates ready-to-paste JSON-LD `sameAs` array & `about`/`mentions` snippet.
 */
export function buildJsonLdEntitySnippet(
  brandOrTopic: string,
  entities: WikidataEntity[],
  siteUrl?: string
): Record<string, unknown> {
  const sameAs = entities.flatMap((e) =>
    e.wikipediaUrl ? [e.wikidataUrl, e.wikipediaUrl] : [e.wikidataUrl]
  );
  return {
    '@context': 'https://schema.org',
    '@type': siteUrl ? 'Organization' : 'Thing',
    name: brandOrTopic,
    ...(siteUrl ? { url: siteUrl } : {}),
    sameAs: [...new Set(sameAs)],
  };
}
