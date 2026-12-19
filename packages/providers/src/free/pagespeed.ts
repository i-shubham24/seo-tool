import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import pagespeedFixture from './__fixtures__/pagespeed-response.json' with { type: 'json' };

export const CwvSnapshotSchema = z.object({
  url: z.string().url(),
  strategy: z.enum(['mobile', 'desktop']).default('mobile'),
  performanceScore: z.number().min(0).max(100),
  lcpMs: z.number().nonnegative().nullable(),
  inpMs: z.number().nonnegative().nullable(),
  cls: z.number().nonnegative().nullable(),
  fcpMs: z.number().nonnegative().nullable(),
  ttfbMs: z.number().nonnegative().nullable(),
});

export type CwvSnapshot = z.infer<typeof CwvSnapshotSchema>;

export const PageSpeedApiResponseSchema = z.object({
  id: z.string(),
  lighthouseResult: z.object({
    categories: z.object({
      performance: z
        .object({
          score: z.number().min(0).max(1).nullable(),
        })
        .optional(),
    }),
    audits: z
      .record(
        z.object({
          numericValue: z.number().optional(),
        })
      )
      .default({}),
  }),
  loadingExperience: z
    .object({
      metrics: z
        .object({
          INTERACTION_TO_NEXT_PAINT: z
            .object({ percentile: z.number().optional() })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

export function normalizePageSpeedResponse(
  raw: unknown,
  strategy: 'mobile' | 'desktop' = 'mobile'
): CwvSnapshot {
  const parsed = PageSpeedApiResponseSchema.parse(raw);
  const audits = parsed.lighthouseResult.audits;
  const perfScoreRaw = parsed.lighthouseResult.categories.performance?.score ?? 0;

  return CwvSnapshotSchema.parse({
    url: parsed.id,
    strategy,
    performanceScore: Math.round(perfScoreRaw * 100),
    lcpMs: audits['largest-contentful-paint']?.numericValue ?? null,
    inpMs:
      parsed.loadingExperience?.metrics?.INTERACTION_TO_NEXT_PAINT?.percentile ??
      audits['interaction-to-next-paint']?.numericValue ??
      null,
    cls: audits['cumulative-layout-shift']?.numericValue ?? null,
    fcpMs: audits['first-contentful-paint']?.numericValue ?? null,
    ttfbMs: audits['server-response-time']?.numericValue ?? null,
  });
}

export async function fetchPageSpeedSnapshot(
  targetUrl: string,
  strategy: 'mobile' | 'desktop' = 'mobile'
): Promise<CwvSnapshot> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return normalizePageSpeedResponse(pagespeedFixture, strategy);
  }

  const apiKey = process.env.PAGESPEED_API_KEY;
  const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : '';
  const url = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(
    targetUrl
  )}&strategy=${strategy}&category=performance&category=seo${keyParam}`;

  const res = await fetchWithRetry(url, { method: 'GET' }, { timeoutMs: 30_000 });
  return normalizePageSpeedResponse(await res.json(), strategy);
}
