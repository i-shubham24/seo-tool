import { z } from 'zod';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { fetchWithRetry } from '../http.js';
import { normalizeDomain } from '../normalize.js';
import { fetchPageSpeedSnapshot } from './pagespeed.js';

export const BulkCwvTemplateResultSchema = z.object({
  url: z.string().url(),
  templateGroup: z.string().min(1),
  strategy: z.enum(['mobile', 'desktop']),
  performanceScore: z.number().int().min(0).max(100),
  lcpMs: z.number().int().nonnegative().nullable(),
  inpMs: z.number().int().nonnegative().nullable(),
  cls: z.number().nonnegative().nullable(),
  ttfbMs: z.number().int().nonnegative().nullable(),
  source: z.string(),
});
export type BulkCwvTemplateResult = z.infer<typeof BulkCwvTemplateResultSchema>;

export function deriveTemplateGroup(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segs = parsed.pathname.split('/').filter(Boolean);
    if (segs.length === 0) return '/';
    return `/${segs[0]}`;
  } catch {
    return '/';
  }
}

export function extractSitemapUrlsFromXml(xml: string, limit = 30): string[] {
  const urls: string[] = [];
  const locRegex = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
  let match: RegExpExecArray | null;
  while ((match = locRegex.exec(xml)) !== null) {
    const candidate = match[1]?.trim();
    if (candidate && (candidate.startsWith('http://') || candidate.startsWith('https://'))) {
      urls.push(candidate);
      if (urls.length >= limit) break;
    }
  }
  return Array.from(new Set(urls));
}

export function selectDiverseTemplateUrls(
  urls: string[],
  maxUrls = 6
): string[] {
  const selected: string[] = [];
  const seenGroups = new Set<string>();

  // Pass 1: one representative URL per template prefix
  for (const url of urls) {
    const group = deriveTemplateGroup(url);
    if (!seenGroups.has(group)) {
      seenGroups.add(group);
      selected.push(url);
      if (selected.length >= maxUrls) return selected;
    }
  }

  // Pass 2: fill remaining slots cleanly
  for (const url of urls) {
    if (!selected.includes(url)) {
      selected.push(url);
      if (selected.length >= maxUrls) break;
    }
  }

  return selected;
}

export async function discoverSitemapTemplateUrls(params: {
  domain: string;
  maxUrls?: number;
}): Promise<string[]> {
  const norm = normalizeDomain(params.domain);
  const maxUrls = Math.min(10, Math.max(1, params.maxUrls ?? 5));

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return [
      `https://${norm}/`,
      `https://${norm}/services`,
      `https://${norm}/blog/patient-guide`,
      `https://${norm}/pricing`,
      `https://${norm}/contact`,
    ].slice(0, maxUrls);
  }

  const sitemapCandidate = await validateHttpTargetUrl(`https://${norm}/sitemap.xml`);
  try {
    const res = await fetchWithRetry(
      sitemapCandidate,
      { headers: { Accept: 'application/xml, text/xml' } },
      { timeoutMs: 8_000, maxRetries: 1, ssrfGuard: true }
    );
    if (res.ok) {
      const xml = (await res.text()).slice(0, 800_000);
      const discovered = extractSitemapUrlsFromXml(xml, 60).filter(
        (u) => !u.endsWith('.xml')
      );
      if (discovered.length > 0) {
        return selectDiverseTemplateUrls(discovered, maxUrls);
      }
    }
  } catch {
    // Fallback to root URL if sitemap is missing
  }

  return [`https://${norm}/`];
}

export async function runBulkTemplateCwvScan(params: {
  domain: string;
  urls?: string[];
  strategy?: 'mobile' | 'desktop';
  maxUrls?: number;
}): Promise<BulkCwvTemplateResult[]> {
  const strategy = params.strategy ?? 'mobile';
  const maxUrls = Math.min(10, Math.max(1, params.maxUrls ?? 5));
  const rawTargets =
    params.urls && params.urls.length > 0
      ? params.urls.slice(0, maxUrls)
      : await discoverSitemapTemplateUrls({ domain: params.domain, maxUrls });

  const results: BulkCwvTemplateResult[] = [];
  const skipDns = process.env.MOCK_FREE_PROVIDERS === 'true';

  for (let idx = 0; idx < rawTargets.length; idx += 1) {
    const rawUrl = rawTargets[idx]!;
    const safeUrl = await validateHttpTargetUrl(rawUrl, { skipDnsLookup: skipDns });
    const snap = await fetchPageSpeedSnapshot(safeUrl, strategy);

    // Subtle template variance in mock mode so dashboards display realistic template differences
    const mockOffset = skipDns ? idx * 3 : 0;
    const score = Math.max(35, Math.min(100, snap.performanceScore - mockOffset));

    results.push(
      BulkCwvTemplateResultSchema.parse({
        url: safeUrl,
        templateGroup: deriveTemplateGroup(safeUrl),
        strategy,
        performanceScore: score,
        lcpMs: snap.lcpMs !== null ? Math.round(snap.lcpMs + mockOffset * 45) : null,
        inpMs: snap.inpMs !== null ? Math.round(snap.inpMs + mockOffset * 6) : null,
        cls: snap.cls,
        ttfbMs: snap.ttfbMs !== null ? Math.round(snap.ttfbMs + mockOffset * 10) : null,
        source: skipDns ? 'pagespeed_mock' : 'pagespeed',
      })
    );
  }

  return results;
}
