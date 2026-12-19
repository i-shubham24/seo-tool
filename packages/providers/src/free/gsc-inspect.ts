import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import { refreshGoogleOAuthAccessToken } from './credentials.js';

export const UrlInspectionResultSchema = z.object({
  inspectedUrl: z.string().url(),
  verdict: z.string().default('VERDICT_UNSPECIFIED'),
  coverageState: z.string().nullable().default(null),
  indexingState: z.string().nullable().default(null),
  pageFetchState: z.string().nullable().default(null),
  lastCrawlTime: z.string().nullable().default(null),
  googleCanonical: z.string().nullable().default(null),
  userCanonical: z.string().nullable().default(null),
  mobileUsabilityVerdict: z.string().nullable().default(null),
  richResultsVerdict: z.string().nullable().default(null),
});

export type UrlInspectionResult = z.infer<typeof UrlInspectionResultSchema>;

const RawUrlInspectionResponseSchema = z.object({
  inspectionResult: z
    .object({
      indexStatusResult: z
        .object({
          verdict: z.string().optional(),
          coverageState: z.string().optional(),
          indexingState: z.string().optional(),
          pageFetchState: z.string().optional(),
          lastCrawlTime: z.string().optional(),
          googleCanonical: z.string().optional(),
          userCanonical: z.string().optional(),
        })
        .optional(),
      mobileUsabilityResult: z
        .object({
          verdict: z.string().optional(),
        })
        .optional(),
      richResultsResult: z
        .object({
          verdict: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

export function normalizeUrlInspectionResponse(
  raw: unknown,
  inspectedUrl: string
): UrlInspectionResult {
  const parsed = RawUrlInspectionResponseSchema.parse(raw);
  const idx = parsed.inspectionResult?.indexStatusResult;
  return UrlInspectionResultSchema.parse({
    inspectedUrl,
    verdict: idx?.verdict ?? 'VERDICT_UNSPECIFIED',
    coverageState: idx?.coverageState ?? null,
    indexingState: idx?.indexingState ?? null,
    pageFetchState: idx?.pageFetchState ?? null,
    lastCrawlTime: idx?.lastCrawlTime ?? null,
    googleCanonical: idx?.googleCanonical ?? null,
    userCanonical: idx?.userCanonical ?? null,
    mobileUsabilityVerdict:
      parsed.inspectionResult?.mobileUsabilityResult?.verdict ?? null,
    richResultsVerdict:
      parsed.inspectionResult?.richResultsResult?.verdict ?? null,
  });
}

/**
 * Official free Google Search Console URL Inspection API ($0).
 * Quota: 2,000 queries/day per property via existing webmasters.readonly OAuth token.
 */
export async function inspectGscUrl(params: {
  gscPropertyUri: string;
  inspectionUrl: string;
  accessToken?: string;
  refreshToken?: string;
  languageCode?: string;
}): Promise<UrlInspectionResult> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return UrlInspectionResultSchema.parse({
      inspectedUrl: params.inspectionUrl,
      verdict: 'PASS',
      coverageState: 'Submitted and indexed',
      indexingState: 'INDEXING_ALLOWED',
      pageFetchState: 'SUCCESSFUL',
      lastCrawlTime: new Date().toISOString(),
      googleCanonical: params.inspectionUrl,
      userCanonical: params.inspectionUrl,
      mobileUsabilityVerdict: 'PASS',
      richResultsVerdict: 'PASS',
    });
  }

  const accessToken =
    params.accessToken ??
    (params.refreshToken
      ? await refreshGoogleOAuthAccessToken(params.refreshToken)
      : (() => {
          throw new Error('Either accessToken or refreshToken is required for GSC URL Inspection');
        })());

  const endpoint = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
  const res = await fetchWithRetry(
    endpoint,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        inspectionUrl: params.inspectionUrl,
        siteUrl: params.gscPropertyUri,
        languageCode: params.languageCode ?? 'en-US',
      }),
    },
    { timeoutMs: 20_000, maxRetries: 2 }
  );

  return normalizeUrlInspectionResponse(await res.json(), params.inspectionUrl);
}
