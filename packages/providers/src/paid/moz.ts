import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import { normalizeDomain } from '../normalize.js';
import mozFixture from '../../test/fixtures/moz-site-metrics.json' with { type: 'json' };

/**
 * Moz Links data (Domain Authority, linking root domains, external links, spam score).
 *
 * Two auth styles are supported, whichever is configured:
 *  - MOZ_API_TOKEN  → current Moz API (JSON-RPC, `x-moz-token` header, method data.site.metrics.fetch)
 *  - MOZ_ACCESS_ID + MOZ_SECRET_KEY → legacy Links API v2 (`/v2/url_metrics`, HTTP Basic)
 * Responses are parsed tolerantly because Moz has renamed fields between versions.
 */
const num = z.union([z.number(), z.string()]).transform((v) => Number(v)).pipe(z.number().finite());

const MozMetricsSchema = z
  .object({
    domain_authority: num.optional(),
    page_authority: num.optional(),
    spam_score: num.nullable().optional(),
    root_domains_to_root_domain: num.optional(),
    external_pages_to_root_domain: num.optional(),
    pages_to_root_domain: num.optional(),
  })
  .passthrough();

const JsonRpcResponseSchema = z.object({
  result: z
    .object({ site_metrics: MozMetricsSchema.optional() })
    .passthrough()
    .optional(),
  error: z.object({ message: z.string().optional(), code: z.unknown().optional() }).passthrough().optional(),
});

const LegacyResponseSchema = z.object({ results: z.array(MozMetricsSchema).default([]) });

export interface MozSiteMetrics {
  domain: string;
  domainAuthority: number | null;
  pageAuthority: number | null;
  spamScore: number | null;
  linkingRootDomains: number;
  externalLinks: number;
}

export function isMozConfigured(): boolean {
  return Boolean(
    process.env.MOZ_API_TOKEN?.trim() ||
      (process.env.MOZ_ACCESS_ID?.trim() && process.env.MOZ_SECRET_KEY?.trim())
  );
}

function toMetrics(domain: string, m: z.infer<typeof MozMetricsSchema> | undefined): MozSiteMetrics {
  if (!m) throw new Error(`Moz returned no metrics for ${domain}`);
  return {
    domain,
    domainAuthority: m.domain_authority ?? null,
    pageAuthority: m.page_authority ?? null,
    spamScore: m.spam_score ?? null,
    linkingRootDomains: Math.max(0, Math.round(m.root_domains_to_root_domain ?? 0)),
    externalLinks: Math.max(0, Math.round(m.external_pages_to_root_domain ?? 0)),
  };
}

export async function fetchMozSiteMetrics(rawDomain: string): Promise<MozSiteMetrics> {
  const domain = normalizeDomain(rawDomain);

  if (process.env.MOCK_PAID_PROVIDERS === 'true') {
    return toMetrics(domain, JsonRpcResponseSchema.parse(mozFixture).result?.site_metrics);
  }

  const token = process.env.MOZ_API_TOKEN?.trim();
  if (token) {
    const res = await fetchWithRetry(
      'https://api.moz.com/jsonrpc',
      {
        method: 'POST',
        headers: { 'x-moz-token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: randomUUID(),
          method: 'data.site.metrics.fetch',
          params: { data: { site_query: { query: domain, scope: 'domain' } } },
        }),
      },
      { timeoutMs: 20_000, maxRetries: 1 }
    );
    const parsed = JsonRpcResponseSchema.parse(await res.json());
    if (parsed.error) throw new Error(`Moz API error: ${parsed.error.message ?? 'unknown'}`);
    return toMetrics(domain, parsed.result?.site_metrics);
  }

  const id = process.env.MOZ_ACCESS_ID?.trim();
  const secret = process.env.MOZ_SECRET_KEY?.trim();
  if (!id || !secret) throw new Error('Moz is not configured (set MOZ_API_TOKEN)');
  const res = await fetchWithRetry(
    'https://lsapi.seomoz.com/v2/url_metrics',
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ targets: [domain] }),
    },
    { timeoutMs: 20_000, maxRetries: 1 }
  );
  return toMetrics(domain, LegacyResponseSchema.parse(await res.json()).results[0]);
}
