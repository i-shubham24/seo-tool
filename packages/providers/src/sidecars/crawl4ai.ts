import { z } from 'zod';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { fetchWithRetry } from '../http.js';
import crawl4aiFixture from '../../test/fixtures/crawl4ai-crawl.json' with { type: 'json' };

export const Crawl4AiRequestSchema = z.object({
  urls: z.array(z.string().url()).min(1).max(10),
  browser_config: z
    .object({
      type: z.literal('BrowserConfig'),
      params: z.object({
        headless: z.literal(true),
        text_mode: z.literal(true),
      }),
    })
    .optional(),
  crawler_config: z
    .object({
      type: z.literal('CrawlerRunConfig'),
      params: z.object({
        cache_mode: z.literal('bypass'),
        word_count_threshold: z.number().default(10),
        excluded_tags: z
          .array(z.string())
          .default(['nav', 'footer', 'aside', 'script', 'style']),
      }),
    })
    .optional(),
});

export const NormalizedPageScrapeSchema = z.object({
  url: z.string().url(),
  title: z.string().nullable(),
  metaDescription: z.string().nullable(),
  h1Tags: z.array(z.string()),
  headings: z.array(
    z.object({
      level: z.number().int().min(1).max(6),
      text: z.string(),
    })
  ),
  schemaTypes: z.array(z.string()),
  wordCount: z.number().int().nonnegative(),
  cleanMarkdown: z.string(),
});

export type NormalizedPageScrape = z.infer<typeof NormalizedPageScrapeSchema>;

const RawCrawl4AiResponseSchema = z.object({
  results: z
    .array(
      z
        .object({
          url: z.string().url(),
          success: z.boolean().optional(),
          markdown: z
            .union([
              z.string(),
              z.object({ raw_markdown: z.string().optional() }),
            ])
            .optional(),
          metadata: z
            .object({
              title: z.string().nullable().optional(),
              description: z.string().nullable().optional(),
            })
            .passthrough()
            .optional(),
          html: z.string().optional(),
        })
        .passthrough()
    )
    .default([]),
});

function extractHeadingsFromMarkdown(markdown: string): {
  h1Tags: string[];
  headings: Array<{ level: number; text: string }>;
} {
  const headings: Array<{ level: number; text: string }> = [];
  const h1Tags: string[] = [];

  for (const line of markdown.split(/\r?\n/)) {
    const match = /^(#{1,6})\s+(.+)$/.exec(line.trim());
    if (!match) continue;
    const level = match[1]!.length;
    const text = match[2]!.trim();
    if (!text) continue;
    headings.push({ level, text });
    if (level === 1) h1Tags.push(text);
  }

  return { h1Tags, headings };
}

function extractSchemaTypes(html?: string): string[] {
  if (!html) return [];
  const types = new Set<string>();
  const matches = html.matchAll(/"@type"\s*:\s*"([^"]+)"/g);
  for (const m of matches) {
    if (m[1]) types.add(m[1]);
  }
  return Array.from(types);
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function normalizeCrawl4AiResponse(raw: unknown): NormalizedPageScrape[] {
  const parsed = RawCrawl4AiResponseSchema.parse(raw);

  return parsed.results.map((item) => {
    const markdown =
      typeof item.markdown === 'string'
        ? item.markdown
        : (item.markdown?.raw_markdown ?? '');
    const { h1Tags, headings } = extractHeadingsFromMarkdown(markdown);
    const schemaTypes = extractSchemaTypes(item.html);

    return NormalizedPageScrapeSchema.parse({
      url: item.url,
      title: item.metadata?.title ?? null,
      metaDescription: item.metadata?.description ?? null,
      h1Tags,
      headings,
      schemaTypes,
      wordCount: countWords(markdown),
      cleanMarkdown: markdown,
    });
  });
}

/**
 * Scrapes up to 10 SSRF-validated competitor URLs via internal Crawl4AI sidecar.
 * Sends mandatory `Authorization: Bearer ${CRAWL4AI_API_TOKEN}` header.
 */
export async function crawlPagesWithCrawl4Ai(
  rawUrls: string[]
): Promise<NormalizedPageScrape[]> {
  if (rawUrls.length === 0) return [];
  if (rawUrls.length > 10) {
    throw new Error('Crawl4AI accepts at most 10 URLs per /crawl batch');
  }

  const validatedUrls = await Promise.all(
    rawUrls.map((u) => validateHttpTargetUrl(u))
  );

  const reqPayload = Crawl4AiRequestSchema.parse({
    urls: validatedUrls,
    browser_config: {
      type: 'BrowserConfig',
      params: { headless: true, text_mode: true },
    },
    crawler_config: {
      type: 'CrawlerRunConfig',
      params: {
        cache_mode: 'bypass',
        word_count_threshold: 10,
        excluded_tags: ['nav', 'footer', 'aside', 'script', 'style'],
      },
    },
  });

  if (process.env.MOCK_SIDECARS === 'true') {
    const normalized = normalizeCrawl4AiResponse(crawl4aiFixture);
    if (validatedUrls.length === 1 && normalized[0]) {
      return [{ ...normalized[0], url: validatedUrls[0]! }];
    }
    return normalized;
  }

  const token = process.env.CRAWL4AI_API_TOKEN;
  if (!token) {
    throw new Error('CRAWL4AI_API_TOKEN is required for Crawl4AI requests');
  }

  const baseUrl = (process.env.CRAWL4AI_BASE_URL ?? 'http://crawl4ai:11235').replace(
    /\/+$/,
    ''
  );

  const res = await fetchWithRetry(
    `${baseUrl}/crawl`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(reqPayload),
    },
    { timeoutMs: 45_000, maxRetries: 2 }
  );

  return normalizeCrawl4AiResponse(await res.json());
}
