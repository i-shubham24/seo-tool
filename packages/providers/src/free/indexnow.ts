import { z } from 'zod';
import { validateAuditTargetDomain } from '../audit/validate-target.js';
import { fetchWithRetry } from '../http.js';

export const IndexNowSubmitInputSchema = z.object({
  host: z.string().min(3).max(253),
  key: z
    .string()
    .regex(/^[a-zA-Z0-9-]{8,128}$/, 'IndexNow key must be 8–128 alphanumeric or hyphen chars'),
  keyLocation: z.string().url().optional(),
  urlList: z.array(z.string().url()).min(1).max(10_000),
});

export type IndexNowSubmitInput = z.infer<typeof IndexNowSubmitInputSchema>;

export const IndexNowSubmitResultSchema = z.object({
  host: z.string(),
  submittedCount: z.number().int().nonnegative(),
  statusCode: z.number().int(),
  accepted: z.boolean(),
  endpoint: z.string().url(),
});

export type IndexNowSubmitResult = z.infer<typeof IndexNowSubmitResultSchema>;

/**
 * Free IndexNow protocol submission (Microsoft Bing, Yandex, Seznam, Naver).
 * Validates hostname (SSRF guard) and ensures every submitted URL matches host.
 */
export async function submitIndexNowUrls(
  rawInput: IndexNowSubmitInput
): Promise<IndexNowSubmitResult> {
  const input = IndexNowSubmitInputSchema.parse(rawInput);
  const normalizedHost = input.host
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./, '');

  const validated = await validateAuditTargetDomain(normalizedHost, {
    skipDnsLookup: process.env.MOCK_FREE_PROVIDERS === 'true',
  });
  const safeHost = validated.replace(/^www\./, '');

  // Enforce same-domain scope so clients/staff cannot abuse IndexNow for arbitrary hosts
  const filteredUrls = input.urlList.filter((rawUrl) => {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const hostNoWww = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return hostNoWww === safeHost;
  });

  if (filteredUrls.length === 0) {
    throw new Error(`No URLs matched verified host "${safeHost}".`);
  }

  const endpoint = 'https://api.indexnow.org/indexnow';
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return IndexNowSubmitResultSchema.parse({
      host: safeHost,
      submittedCount: filteredUrls.length,
      statusCode: 202,
      accepted: true,
      endpoint,
    });
  }

  const body = {
    host: new URL(filteredUrls[0]!).hostname,
    key: input.key,
    ...(input.keyLocation ? { keyLocation: input.keyLocation } : {}),
    urlList: filteredUrls,
  };

  const res = await fetchWithRetry(
    endpoint,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    },
    { timeoutMs: 15_000, maxRetries: 2 }
  );

  // IndexNow returns 200 (OK) or 202 (Accepted, key verification pending)
  return IndexNowSubmitResultSchema.parse({
    host: safeHost,
    submittedCount: filteredUrls.length,
    statusCode: res.status,
    accepted: res.status === 200 || res.status === 202,
    endpoint,
  });
}
