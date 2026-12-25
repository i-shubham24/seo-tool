import { fetchFollowingSafely } from '../http.js';
import { z } from 'zod';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { normalizeDomain } from '../normalize.js';

export const OnPageSnapshotSchema = z.object({
  url: z.string(),
  domain: z.string(),
  reachable: z.boolean(),
  httpStatus: z.number().int().nonnegative(),
  note: z.string().nullable().default(null),
  title: z.string().nullable().default(null),
  titleLength: z.number().int().nonnegative().default(0),
  metaDescription: z.string().nullable().default(null),
  metaDescriptionLength: z.number().int().nonnegative().default(0),
  canonicalUrl: z.string().nullable().default(null),
  hasCanonical: z.boolean().default(false),
  robotsMeta: z.string().nullable().default(null),
  h1Count: z.number().int().nonnegative().default(0),
  h1Texts: z.array(z.string()).default([]),
  h2Count: z.number().int().nonnegative().default(0),
  h2Texts: z.array(z.string()).default([]),
  h3Count: z.number().int().nonnegative().default(0),
  wordCount: z.number().int().nonnegative().default(0),
  internalLinksCount: z.number().int().nonnegative().default(0),
  externalLinksCount: z.number().int().nonnegative().default(0),
  imagesCount: z.number().int().nonnegative().default(0),
  imagesMissingAltCount: z.number().int().nonnegative().default(0),
  jsonLdTypes: z.array(z.string()).default([]),
  hasLlmsTxt: z.boolean().nullable().default(null),
});

export type OnPageSnapshot = z.infer<typeof OnPageSnapshotSchema>;

function decodeEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '));
}

function extractMetaContent(html: string, nameOrProp: string): string | null {
  const escaped = nameOrProp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern1 = new RegExp(
    `<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`,
    'i'
  );
  const pattern2 = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${escaped}["'][^>]*>`,
    'i'
  );
  const m = pattern1.exec(html) ?? pattern2.exec(html);
  return m?.[1] ? decodeEntities(m[1]) : null;
}

function extractJsonLdTypes(html: string): string[] {
  const types = new Set<string>();
  const scriptRe =
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  const collect = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) collect(item);
      return;
    }
    const obj = node as Record<string, unknown>;
    const t = obj['@type'];
    if (typeof t === 'string' && t.trim()) {
      types.add(t.trim());
    } else if (Array.isArray(t)) {
      for (const val of t) {
        if (typeof val === 'string' && val.trim()) types.add(val.trim());
      }
    }
    if (obj['@graph']) collect(obj['@graph']);
  };

  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    const rawJson = (match[1] ?? '').trim();
    if (!rawJson) continue;
    try {
      collect(JSON.parse(rawJson));
    } catch {
      // Ignore malformed JSON-LD script blocks cleanly
    }
  }
  return Array.from(types).sort();
}

export function extractOnPageSignalsFromHtml(
  html: string,
  pageUrl: string
): Omit<OnPageSnapshot, 'reachable' | 'httpStatus' | 'note' | 'hasLlmsTxt'> {
  const domain = normalizeDomain(pageUrl);

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch?.[1] ? stripTags(titleMatch[1]) : null;

  const metaDescription = extractMetaContent(html, 'description');
  const robotsMeta = extractMetaContent(html, 'robots');

  const canonicalMatch =
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["'][^>]*>/i.exec(html) ??
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["'][^>]*>/i.exec(html);
  const canonicalUrl = canonicalMatch?.[1]?.trim() ?? null;

  const extractHeadings = (tag: 'h1' | 'h2' | 'h3') => {
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi');
    const items: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const cleaned = stripTags(m[1] ?? '');
      if (cleaned) items.push(cleaned.slice(0, 140));
    }
    return items;
  };

  const h1Texts = extractHeadings('h1');
  const h2Texts = extractHeadings('h2');
  const h3Texts = extractHeadings('h3');

  // Remove script/style/noscript before word count
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const bodyRaw = (bodyMatch?.[1] ?? html)
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ');
  const bodyText = stripTags(bodyRaw);
  const wordCount = bodyText ? bodyText.split(/\s+/).filter(Boolean).length : 0;

  let internalLinksCount = 0;
  let externalLinksCount = 0;
  const linkRe = /<a\b[^>]*\bhref=["']([^"']+)["']/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(html)) !== null) {
    const href = (lm[1] ?? '').trim();
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
      continue;
    }
    try {
      const resolved = new URL(href, pageUrl);
      if (normalizeDomain(resolved.href) === domain) {
        internalLinksCount++;
      } else {
        externalLinksCount++;
      }
    } catch {
      internalLinksCount++;
    }
  }

  let imagesCount = 0;
  let imagesMissingAltCount = 0;
  const imgRe = /<img\b[^>]*>/gi;
  let im: RegExpExecArray | null;
  while ((im = imgRe.exec(html)) !== null) {
    imagesCount++;
    const tag = im[0];
    const altMatch = /\balt=["']([^"']*)["']/i.exec(tag);
    if (!altMatch || !altMatch[1]?.trim()) {
      imagesMissingAltCount++;
    }
  }

  return {
    url: pageUrl,
    domain,
    title,
    titleLength: title?.length ?? 0,
    metaDescription,
    metaDescriptionLength: metaDescription?.length ?? 0,
    canonicalUrl,
    hasCanonical: Boolean(canonicalUrl),
    robotsMeta,
    h1Count: h1Texts.length,
    h1Texts: h1Texts.slice(0, 5),
    h2Count: h2Texts.length,
    h2Texts: h2Texts.slice(0, 12),
    h3Count: h3Texts.length,
    wordCount,
    internalLinksCount,
    externalLinksCount,
    imagesCount,
    imagesMissingAltCount,
    jsonLdTypes: extractJsonLdTypes(html),
  };
}

/**
 * SSRF-safe live $0 on-page SEO & GEO signal extractor for client vs competitor comparison.
 */
export async function fetchOnPageSnapshot(rawUrl: string): Promise<OnPageSnapshot> {
  const normalizedInput = rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`;
  const domain = normalizeDomain(normalizedInput);

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    const isComp = !domain.includes('acme') && !domain.includes('aurex');
    return OnPageSnapshotSchema.parse({
      url: normalizedInput,
      domain,
      reachable: true,
      httpStatus: 200,
      note: 'Mock snapshot',
      title: isComp ? `${domain} — Complete Commercial Parts & Guides` : `${domain} — Official Store`,
      titleLength: isComp ? 54 : 28,
      metaDescription: isComp
        ? 'Extensive catalogue with technical specs, FAQs, and same-day dispatch across Australia.'
        : 'Welcome to our store.',
      metaDescriptionLength: isComp ? 89 : 21,
      canonicalUrl: normalizedInput,
      hasCanonical: true,
      robotsMeta: 'index, follow',
      h1Count: 1,
      h1Texts: [isComp ? 'Commercial Truck & Trailer Parts' : 'Truck Parts'],
      h2Count: isComp ? 9 : 3,
      h2Texts: isComp ? ['Shop by Brand', 'Replacement Parts', 'FAQs', 'Fleet Solutions'] : ['Products', 'Contact'],
      h3Count: isComp ? 16 : 4,
      wordCount: isComp ? 1420 : 380,
      internalLinksCount: isComp ? 64 : 18,
      externalLinksCount: isComp ? 5 : 2,
      imagesCount: isComp ? 22 : 10,
      imagesMissingAltCount: isComp ? 1 : 4,
      jsonLdTypes: isComp
        ? ['BreadcrumbList', 'FAQPage', 'Organization', 'Product']
        : ['Organization'],
      hasLlmsTxt: isComp ? true : false,
    });
  }

  let safeUrl: string;
  try {
    safeUrl = await validateHttpTargetUrl(normalizedInput);
  } catch (err) {
    return OnPageSnapshotSchema.parse({
      url: normalizedInput,
      domain,
      reachable: false,
      httpStatus: 0,
      note: err instanceof Error ? err.message : 'Blocked target URL',
    });
  }

  try {
    // Follows redirects itself, re-checking each hop against internal addresses.
    const res = await fetchFollowingSafely(safeUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(12_000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; SEOAgencyIntelligenceBot/1.0; +https://localhost)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
    });

    if (!res.ok) {
      return OnPageSnapshotSchema.parse({
        url: safeUrl,
        domain,
        reachable: false,
        httpStatus: res.status,
        note:
          res.status === 403
            ? 'Blocked automated fetch (WAF / bot protection).'
            : `Target returned HTTP ${res.status}.`,
      });
    }

    const html = await res.text();
    const signals = extractOnPageSignalsFromHtml(html, res.url || safeUrl);

    let hasLlmsTxt: boolean | null = null;
    try {
      const origin = new URL(res.url || safeUrl).origin;
      const llmsRes = await fetchFollowingSafely(`${origin}/llms.txt`, {
        method: 'GET',
        signal: AbortSignal.timeout(4_000),
      });
      hasLlmsTxt = llmsRes.ok;
    } catch {
      hasLlmsTxt = null;
    }

    return OnPageSnapshotSchema.parse({
      ...signals,
      reachable: true,
      httpStatus: res.status,
      note: null,
      hasLlmsTxt,
    });
  } catch (err) {
    return OnPageSnapshotSchema.parse({
      url: safeUrl,
      domain,
      reachable: false,
      httpStatus: 0,
      note: err instanceof Error ? err.message.slice(0, 180) : 'Fetch failed',
    });
  }
}
