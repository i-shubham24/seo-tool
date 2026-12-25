import { z } from 'zod';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { fetchWithRetry } from '../http.js';
import { normalizeDomain } from '../normalize.js';

export const CommonCrawlCollectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  'cdx-api': z.string().url(),
});

export const CommonCrawlCdxRecordSchema = z.object({
  urlkey: z.string().optional(),
  timestamp: z.string().optional(),
  url: z.string().url(),
  mime: z.string().optional().default('unknown'),
  status: z.string().optional().default('200'),
});
export type CommonCrawlCdxRecord = z.infer<typeof CommonCrawlCdxRecordSchema>;

export const FreeBacklinkProfileSchema = z.object({
  normalizedDomain: z.string().min(1),
  crawlId: z.string().min(1),
  indexedUrlsSampleCount: z.number().int().nonnegative(),
  sampleUrls: z.array(
    z.object({
      url: z.string().url(),
      mime: z.string(),
      status: z.string(),
      timestamp: z.string().optional(),
    })
  ),
  resourcePageCandidates: z.array(z.string().url()),
  topHostSections: z.array(
    z.object({
      prefix: z.string(),
      count: z.number().int().nonnegative(),
    })
  ),
});
export type FreeBacklinkProfile = z.infer<typeof FreeBacklinkProfileSchema>;

export const BrokenLinkProspectSchema = z.object({
  sourceUrl: z.string().url(),
  brokenUrl: z.string().url(),
  anchorText: z.string(),
  httpStatus: z.number().int().min(0),
  reason: z.string(),
});
export type BrokenLinkProspect = z.infer<typeof BrokenLinkProspectSchema>;

const DEFAULT_FALLBACK_CDX_API =
  'https://index.commoncrawl.org/CC-MAIN-2025-51-index';

export function parseCommonCrawlNdjson(rawText: string): CommonCrawlCdxRecord[] {
  const results: CommonCrawlCdxRecord[] = [];
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsedJson = JSON.parse(trimmed) as unknown;
      const valid = CommonCrawlCdxRecordSchema.safeParse(parsedJson);
      if (valid.success) {
        results.push(valid.data);
      }
    } catch {
      // Skip malformed CDX line safely
    }
  }
  return results;
}

export function extractExternalLinksFromHtml(
  html: string,
  sourceUrl: string
): Array<{ url: string; anchorText: string }> {
  const sourceHost = normalizeDomain(sourceUrl);
  const anchorRegex =
    /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  const deduped = new Map<string, { url: string; anchorText: string }>();

  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(html)) !== null) {
    const rawHref = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (
      !rawHref ||
      rawHref.startsWith('#') ||
      rawHref.startsWith('mailto:') ||
      rawHref.startsWith('tel:') ||
      rawHref.startsWith('javascript:')
    ) {
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(rawHref, sourceUrl);
    } catch {
      continue;
    }

    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      continue;
    }

    const linkHost = normalizeDomain(resolved.hostname);
    if (!linkHost || linkHost === sourceHost || linkHost.endsWith(`.${sourceHost}`)) {
      continue;
    }

    const cleanAnchor = (match[4] ?? '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);

    const canonical = resolved.toString().split('#')[0]!;
    if (!deduped.has(canonical)) {
      deduped.set(canonical, { url: canonical, anchorText: cleanAnchor });
    }
  }

  return Array.from(deduped.values());
}

function summarizeHostSections(
  records: CommonCrawlCdxRecord[]
): Array<{ prefix: string; count: number }> {
  const counts = new Map<string, number>();
  for (const r of records) {
    try {
      const u = new URL(r.url);
      const firstSeg = u.pathname.split('/').filter(Boolean)[0] ?? '';
      const prefix = firstSeg ? `/${firstSeg}` : '/';
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    } catch {
      // ignore invalid URL
    }
  }
  return Array.from(counts.entries())
    .map(([prefix, count]) => ({ prefix, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
}

function pickResourceCandidateUrls(records: CommonCrawlCdxRecord[]): string[] {
  const scored = records
    .filter((r) => r.status === '200' && r.mime.includes('html'))
    .map((r) => {
      const lower = r.url.toLowerCase();
      let score = 1;
      if (/\b(blog|guide|resource|resources|links|article|learn|tools)\b/.test(lower)) {
        score += 5;
      }
      if (lower.split('/').length >= 4) score += 2;
      return { url: r.url, score };
    })
    .sort((a, b) => b.score - a.score);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of scored) {
    if (!seen.has(item.url)) {
      seen.add(item.url);
      unique.push(item.url);
    }
    if (unique.length >= 10) break;
  }
  return unique;
}

function buildMockBacklinkProfile(domain: string): FreeBacklinkProfile {
  const norm = normalizeDomain(domain);
  return FreeBacklinkProfileSchema.parse({
    normalizedDomain: norm,
    crawlId: 'CC-MAIN-2026-MOCK',
    indexedUrlsSampleCount: 42,
    sampleUrls: [
      {
        url: `https://${norm}/`,
        mime: 'text/html',
        status: '200',
        timestamp: '20261201000000',
      },
      {
        url: `https://${norm}/blog/patient-resources`,
        mime: 'text/html',
        status: '200',
        timestamp: '20261201000000',
      },
      {
        url: `https://${norm}/guides/cost-and-insurance`,
        mime: 'text/html',
        status: '200',
        timestamp: '20261201000000',
      },
    ],
    resourcePageCandidates: [
      `https://${norm}/blog/patient-resources`,
      `https://${norm}/guides/cost-and-insurance`,
    ],
    topHostSections: [
      { prefix: '/blog', count: 18 },
      { prefix: '/guides', count: 11 },
      { prefix: '/services', count: 9 },
      { prefix: '/', count: 4 },
    ],
  });
}

function buildMockBrokenLinks(competitorDomain: string): BrokenLinkProspect[] {
  const norm = normalizeDomain(competitorDomain);
  return [
    BrokenLinkProspectSchema.parse({
      sourceUrl: `https://${norm}/blog/patient-resources`,
      brokenUrl: 'https://legacy-health-stats.example.org/2019-report.pdf',
      anchorText: 'annual clinical care survey',
      httpStatus: 404,
      reason: 'HTTP 404 Not Found',
    }),
    BrokenLinkProspectSchema.parse({
      sourceUrl: `https://${norm}/guides/cost-and-insurance`,
      brokenUrl: 'https://old-association-directory.example.net/pricing-guide',
      anchorText: 'regional fee benchmark guide',
      httpStatus: 410,
      reason: 'HTTP 410 Gone',
    }),
  ];
}

async function resolveRecentCommonCrawlCollections(): Promise<
  Array<{ id: string; cdxApi: string }>
> {
  try {
    const res = await fetchWithRetry(
      'https://index.commoncrawl.org/collinfo.json',
      { headers: { Accept: 'application/json' } },
      { timeoutMs: 8_000, maxRetries: 1 }
    );
    if (res.ok) {
      const parsed = z.array(CommonCrawlCollectionSchema).safeParse(await res.json());
      if (parsed.success && parsed.data.length > 0) {
        return parsed.data.slice(0, 3).map((c) => ({
          id: c.id,
          cdxApi: c['cdx-api'],
        }));
      }
    }
  } catch {
    // Fallback to known recent index
  }
  return [
    {
      id: 'CC-MAIN-2025-51',
      cdxApi: DEFAULT_FALLBACK_CDX_API,
    },
  ];
}

/**
 * Fetches domain crawl footprint & resource page candidates from Common Crawl's free public CDX index.
 */
export async function fetchCommonCrawlDomainFootprint(params: {
  domain: string;
  limit?: number;
}): Promise<FreeBacklinkProfile> {
  const norm = normalizeDomain(params.domain);
  const limit = Math.min(200, Math.max(10, params.limit ?? 80));

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return buildMockBacklinkProfile(norm);
  }

  const collections = await resolveRecentCommonCrawlCollections();
  const urlPatterns = [`www.${norm}/*`, `${norm}/*`];

  let chosenCrawlId = collections[0]?.id ?? 'CC-MAIN-2025-51';
  const combinedRecords: CommonCrawlCdxRecord[] = [];
  const seenUrls = new Set<string>();

  for (const collection of collections.slice(0, 2)) {
    chosenCrawlId = collection.id;
    for (const pattern of urlPatterns) {
      const cdxUrl =
        `${collection.cdxApi}?url=${encodeURIComponent(pattern)}` +
        `&output=json&filter=status:200&limit=${limit}`;

      try {
        const res = await fetchWithRetry(
          cdxUrl,
          {
            headers: {
              Accept: 'application/x-ndjson, text/plain',
              'User-Agent': 'SEOAgencyPlatform/2.0 (CommonCrawl Backlink Footprint)',
            },
          },
          { timeoutMs: 10_000, maxRetries: 0 }
        );

        if (res.ok) {
          const parsed = parseCommonCrawlNdjson(await res.text());
          for (const rec of parsed) {
            if (!seenUrls.has(rec.url)) {
              seenUrls.add(rec.url);
              combinedRecords.push(rec);
            }
          }
        }
      } catch {
        // Common Crawl CDX often returns 404 (not in index) or 504 on busy shards; try next pattern/index gracefully.
      }

      if (combinedRecords.length >= limit) break;
    }
    if (combinedRecords.length > 0) break;
  }

  const records = combinedRecords.slice(0, limit);
  const resourcePageCandidates = pickResourceCandidateUrls(records);

  return FreeBacklinkProfileSchema.parse({
    normalizedDomain: norm,
    crawlId: chosenCrawlId,
    indexedUrlsSampleCount: records.length,
    sampleUrls: records.slice(0, 20).map((r) => ({
      url: r.url,
      mime: r.mime,
      status: r.status,
      timestamp: r.timestamp,
    })),
    resourcePageCandidates,
    topHostSections: summarizeHostSections(records),
  });
}

async function checkExternalUrlStatus(
  targetUrl: string
): Promise<{ broken: boolean; status: number; reason: string }> {
  let safeUrl: string;
  try {
    safeUrl = await validateHttpTargetUrl(targetUrl);
  } catch {
    return { broken: false, status: 0, reason: 'Blocked non-public URL' };
  }

  const opts = (method: 'HEAD' | 'GET') => ({
    method,
    headers: { 'User-Agent': 'SEOAgencyPlatform/2.0 (LinkChecker)' },
  });

  try {
    let res = await fetchWithRetry(safeUrl, opts('HEAD'), {
      timeoutMs: 6_000,
      maxRetries: 0,
      ssrfGuard: true,
    });
    if (res.status === 405 || res.status === 403) {
      res = await fetchWithRetry(safeUrl, opts('GET'), {
        timeoutMs: 6_000,
        maxRetries: 0,
        ssrfGuard: true,
      });
    }
    if (res.status === 404 || res.status === 410 || res.status >= 500) {
      return {
        broken: true,
        status: res.status,
        reason: `HTTP ${res.status}`,
      };
    }
    return { broken: false, status: res.status, reason: 'OK' };
  } catch (err) {
    return {
      broken: true,
      status: 0,
      reason: err instanceof Error ? err.message.slice(0, 120) : 'Unreachable',
    };
  }
}

/**
 * Scans SSRF-validated competitor resource pages for broken outbound links ($0 link-building discovery).
 */
export async function scanCompetitorBrokenOutboundLinks(params: {
  competitorDomain: string;
  candidateUrls?: string[];
  maxPages?: number;
  maxLinksPerPage?: number;
}): Promise<BrokenLinkProspect[]> {
  const norm = normalizeDomain(params.competitorDomain);

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return buildMockBrokenLinks(norm);
  }

  const maxPages = Math.min(8, Math.max(1, params.maxPages ?? 5));
  const maxLinksPerPage = Math.min(15, Math.max(1, params.maxLinksPerPage ?? 10));

  let pages = params.candidateUrls ?? [];
  if (pages.length === 0) {
    const footprint = await fetchCommonCrawlDomainFootprint({ domain: norm, limit: 40 });
    pages =
      footprint.resourcePageCandidates.length > 0
        ? footprint.resourcePageCandidates
        : [`https://${norm}/`];
  }

  const broken: BrokenLinkProspect[] = [];
  const checkedExternal = new Map<
    string,
    { broken: boolean; status: number; reason: string }
  >();

  for (const pageUrl of pages.slice(0, maxPages)) {
    let safeSource: string;
    try {
      safeSource = await validateHttpTargetUrl(pageUrl);
    } catch {
      continue;
    }

    try {
      const res = await fetchWithRetry(
        safeSource,
        {
          headers: {
            Accept: 'text/html',
            'User-Agent': 'SEOAgencyPlatform/2.0 (ResourceScanner)',
          },
        },
        { timeoutMs: 8_000, maxRetries: 1, ssrfGuard: true }
      );
      if (!res.ok) continue;

      const html = (await res.text()).slice(0, 500_000);
      const externalLinks = extractExternalLinksFromHtml(html, safeSource).slice(
        0,
        maxLinksPerPage
      );

      for (const link of externalLinks) {
        let statusResult = checkedExternal.get(link.url);
        if (!statusResult) {
          statusResult = await checkExternalUrlStatus(link.url);
          checkedExternal.set(link.url, statusResult);
        }
        if (statusResult.broken) {
          broken.push(
            BrokenLinkProspectSchema.parse({
              sourceUrl: safeSource,
              brokenUrl: link.url,
              anchorText: link.anchorText,
              httpStatus: statusResult.status,
              reason: statusResult.reason,
            })
          );
        }
      }
    } catch {
      // Skip failing candidate page without failing entire scan
    }
  }

  return broken;
}
