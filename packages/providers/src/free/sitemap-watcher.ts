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
});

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
  });
}

/**
 * SSRF-safe XML Sitemap & Sitemap-Index Watcher ($0).
 * Fetches sitemap.xml (plus up to 5 child sitemaps if sitemapindex) and diffs vs previous run.
 */
export async function fetchAndDiffSitemap(params: {
  sitemapUrl: string;
  previousUrls?: string[];
}): Promise<SitemapDiffResult> {
  const safeUrl = await validateHttpTargetUrl(params.sitemapUrl);

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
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
    { timeoutMs: 15_000, maxRetries: 1 }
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
        { timeoutMs: 12_000, maxRetries: 0 }
      );
      const childParsed = parseSitemapXmlUrls(await childRes.text());
      collected.push(...childParsed.pageUrls);
      if (collected.length >= 5000) break;
    } catch {
      // Skip failing child sitemap without aborting watcher
    }
  }

  const uniqueUrls = [...new Set(collected)].slice(0, 5000);
  return diffSitemapUrls(safeUrl, uniqueUrls, params.previousUrls ?? []);
}
