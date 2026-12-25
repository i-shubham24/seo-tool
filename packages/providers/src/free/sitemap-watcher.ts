import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { fetchWithRetry } from '../http.js';

export const SitemapDiffResultSchema = z.object({
  sitemapUrl: z.string().url(),
  totalUrls: z.number().int().nonnegative(),
  urls: z.array(z.string().url()),
  addedUrls: z.array(z.string().url()),
  removedUrls: z.array(z.string().url()),
  brokenSample: z
    .array(z.object({ url: z.string().url(), status: z.number().int().nonnegative() }))
    .default([]),
  checkedSampleSize: z.number().int().nonnegative().default(0),
});

export type BrokenSitemapUrl = { url: string; status: number };

export type SitemapDiffResult = z.infer<typeof SitemapDiffResultSchema>;

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  trimValues: true,
});

export function parseSitemapXmlUrls(xmlText: string, maxUrls = 5000): {
  pageUrls: string[];
  childSitemaps: string[];
} {
  const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
  const pageUrls: string[] = [];
  const childSitemaps: string[] = [];

  const urlset = parsed.urlset as { url?: unknown } | undefined;
  if (urlset?.url) {
    const items = Array.isArray(urlset.url) ? urlset.url : [urlset.url];
    for (const item of items) {
      const loc = (item as { loc?: unknown })?.loc;
      if (typeof loc === 'string' && /^https?:\/\//i.test(loc.trim())) {
        pageUrls.push(loc.trim());
        if (pageUrls.length >= maxUrls) break;
      }
    }
  }

  const sitemapindex = parsed.sitemapindex as { sitemap?: unknown } | undefined;
  if (sitemapindex?.sitemap) {
    const items = Array.isArray(sitemapindex.sitemap)
      ? sitemapindex.sitemap
      : [sitemapindex.sitemap];
    for (const item of items) {
      const loc = (item as { loc?: unknown })?.loc;
      if (typeof loc === 'string' && /^https?:\/\//i.test(loc.trim())) {
        childSitemaps.push(loc.trim());
        if (childSitemaps.length >= 10) break;
      }
    }
  }

  return {
    pageUrls: [...new Set(pageUrls)],
    childSitemaps: [...new Set(childSitemaps)],
  };
}

export function diffSitemapUrls(
  sitemapUrl: string,
  currentUrls: string[],
  previousUrls: string[]
): SitemapDiffResult {
  const prevSet = new Set(previousUrls);
  const currSet = new Set(currentUrls);

  const addedUrls = currentUrls.filter((u) => !prevSet.has(u)).slice(0, 200);
  const removedUrls = previousUrls.filter((u) => !currSet.has(u)).slice(0, 200);

  return SitemapDiffResultSchema.parse({
    sitemapUrl,
    totalUrls: currentUrls.length,
    urls: currentUrls.slice(0, 5000),
    addedUrls,
    removedUrls,
    brokenSample: [],
    checkedSampleSize: 0,
  });
}

/** Picks the URLs to health-check: newly added first, then an even spread of the rest. */
export function pickHealthCheckSample(
  urls: string[],
  addedUrls: string[],
  sampleSize = 25
): string[] {
  const picked: string[] = [];
  const seen = new Set<string>();
  const push = (u: string) => {
    if (picked.length < sampleSize && !seen.has(u)) {
      seen.add(u);
      picked.push(u);
    }
  };
  addedUrls.forEach(push);
  const rest = urls.filter((u) => !seen.has(u));
  const remaining = sampleSize - picked.length;
  if (remaining > 0 && rest.length > 0) {
    const step = Math.max(1, rest.length / remaining);
    for (let i = 0; i < rest.length && picked.length < sampleSize; i += step) {
      push(rest[Math.floor(i)]!);
    }
  }
  return picked;
}

/** A URL listed in a sitemap is "broken" when it returns 404/410 or any 5xx. */
export function isBrokenStatus(status: number): boolean {
  return status === 404 || status === 410 || status >= 500;
}

type FetchLike = (url: string, init: RequestInit) => Promise<{ status: number }>;

/**
 * SSRF-safe HEAD check (falls back to GET when HEAD is not allowed) with a
 * concurrency limit. Redirects are NOT followed (a 3xx is not "broken" and
 * following could bounce to an internal host). Network errors are reported as status 0
 * but not counted as broken.
 */
export async function checkSitemapUrlHealth(
  urls: string[],
  opts: { concurrency?: number; timeoutMs?: number; fetchImpl?: FetchLike; skipDnsLookup?: boolean } = {}
): Promise<BrokenSitemapUrl[]> {
  const concurrency = Math.max(1, opts.concurrency ?? 5);
  const timeoutMs = opts.timeoutMs ?? 8_000;
  const doFetch: FetchLike = opts.fetchImpl ?? ((u, init) => fetch(u, init));
  const broken: BrokenSitemapUrl[] = [];

  const probe = async (url: string): Promise<number> => {
    try {
      await validateHttpTargetUrl(url, opts.skipDnsLookup ? { skipDnsLookup: true } : {});
    } catch {
      return 0;
    }
    const once = async (method: 'HEAD' | 'GET') => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await doFetch(url, {
          method,
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': 'AssignXpertsSitemapWatcher/1.0' },
        });
        return res.status;
      } finally {
        clearTimeout(timer);
      }
    };
    try {
      const status = await once('HEAD');
      if (status === 405 || status === 501 || status === 403) return await once('GET');
      return status;
    } catch {
      return 0;
    }
  };

  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, urls.length) }, async () => {
    while (next < urls.length) {
      const url = urls[next++]!;
      const status = await probe(url);
      if (isBrokenStatus(status)) broken.push({ url, status });
    }
  });
  await Promise.all(workers);
  return broken;
}

/**
 * SSRF-safe XML Sitemap & Sitemap-Index Watcher ($0).
 * Fetches sitemap.xml (plus up to 5 child sitemaps if sitemapindex) and diffs vs previous run.
 */
export async function fetchAndDiffSitemap(params: {
  sitemapUrl: string;
  previousUrls?: string[];
  /** URLs to HEAD-check for 404/410/5xx (added first). 0 disables. Default 25. */
  healthCheckSample?: number;
}): Promise<SitemapDiffResult> {
  const mockMode = process.env.MOCK_FREE_PROVIDERS === 'true';
  // Mock mode must be fully offline: keep the syntactic SSRF checks, skip DNS.
  const safeUrl = await validateHttpTargetUrl(
    params.sitemapUrl,
    mockMode ? { skipDnsLookup: true } : {}
  );

  if (mockMode) {
    const origin = new URL(safeUrl).origin;
    const mockUrls = [
      `${origin}/`,
      `${origin}/shop`,
      `${origin}/shop/trailer-parts`,
    ];
    return diffSitemapUrls(safeUrl, mockUrls, params.previousUrls ?? []);
  }

  const res = await fetchWithRetry(
    safeUrl,
    {
      method: 'GET',
      headers: {
        'User-Agent': 'AssignXpertsSitemapWatcher/1.0',
        Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.8',
      },
    },
    { timeoutMs: 15_000, maxRetries: 1, ssrfGuard: true }
  );

  const xml = await res.text();
  const root = parseSitemapXmlUrls(xml);
  const collected = [...root.pageUrls];

  for (const childUrl of root.childSitemaps.slice(0, 5)) {
    try {
      const safeChild = await validateHttpTargetUrl(childUrl);
      const childRes = await fetchWithRetry(
        safeChild,
        { method: 'GET', headers: { 'User-Agent': 'AssignXpertsSitemapWatcher/1.0' } },
        { timeoutMs: 12_000, maxRetries: 0, ssrfGuard: true }
      );
      const childParsed = parseSitemapXmlUrls(await childRes.text());
      collected.push(...childParsed.pageUrls);
      if (collected.length >= 5000) break;
    } catch {
      // Skip failing child sitemap without aborting watcher
    }
  }

  const uniqueUrls = [...new Set(collected)].slice(0, 5000);
  const diff = diffSitemapUrls(safeUrl, uniqueUrls, params.previousUrls ?? []);
  if (params.healthCheckSample === 0) return diff;
  const sample = pickHealthCheckSample(diff.urls, diff.addedUrls, params.healthCheckSample ?? 25);
  const brokenSample = await checkSitemapUrlHealth(sample, { concurrency: 5 });
  return { ...diff, brokenSample, checkedSampleSize: sample.length };
}
