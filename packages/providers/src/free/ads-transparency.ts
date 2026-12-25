import { z } from 'zod';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { normalizeDomain } from '../normalize.js';
import { crawlPagesWithCrawl4Ai } from '../sidecars/crawl4ai.js';

export const CompetitorAdCreativeSchema = z.object({
  headline: z.string(),
  format: z.enum(['Search', 'Display', 'Shopping', 'Video', 'Text']),
  snippet: z.string(),
});

export const AdsTransparencyReportSchema = z.object({
  domain: z.string(),
  country: z.string(),
  transparencyUrl: z.string().url(),
  status: z.enum(['active', 'none_detected', 'link_only']),
  advertiserName: z.string().nullable(),
  formatsDetected: z.array(z.string()),
  creatives: z.array(CompetitorAdCreativeSchema),
  note: z.string(),
  fetchedAt: z.string(),
});

export type AdsTransparencyReport = z.infer<typeof AdsTransparencyReportSchema>;
export type CompetitorAdCreative = z.infer<typeof CompetitorAdCreativeSchema>;

export function buildAdsTransparencyUrl(domain: string, country = 'AU'): string {
  const norm = normalizeDomain(domain);
  const region = country.trim().toUpperCase().slice(0, 2) || 'AU';
  return `https://adstransparency.google.com/?region=${encodeURIComponent(region)}&domain=${encodeURIComponent(norm)}`;
}

/** Lines that belong to the Transparency Center page itself, never to an advertiser's ad. */
const PAGE_CHROME =
  /(ads transparency|transparency center|google|home page|privacy|terms|help|sign in|cookie|learn more|about this|see all|region|filter|date range|platform|format|report|feedback|menu|search for)/i;

/**
 * Reads crawled Transparency Center text. The page renders client-side, so a crawl often
 * returns only the page shell (links, nav, "home page"). We report ads only when the text
 * carries a real advertiser signal (an ad count or "verified advertiser"), and drop every
 * line that is a link, a URL or page chrome. Anything else is `unknown`, which the caller
 * turns into `link_only` instead of inventing creatives.
 */
export function parseAdsTransparencyText(
  domain: string,
  text: string
): {
  status: 'active' | 'none_detected' | 'unknown';
  advertiserName: string | null;
  formatsDetected: string[];
  creatives: CompetitorAdCreative[];
} {
  const clean = text.replace(/\r/g, '').trim();
  const lower = clean.toLowerCase();
  const empty = { advertiserName: null, formatsDetected: [], creatives: [] };

  if (
    lower.includes('no ads found') ||
    lower.includes('didn’t find any ads') ||
    lower.includes("didn't find any ads") ||
    /\b0 ads\b/.test(lower)
  ) {
    return { status: 'none_detected', ...empty };
  }

  const adCount = /\b(\d[\d,]*)\s+ads?\b/i.exec(clean);
  const verified = /verified (advertiser|by google)/i.test(clean);
  if (!adCount && !verified) return { status: 'unknown', ...empty };

  const lines = clean
    .split('\n')
    .map((l) => l.replace(/^[#*\->\s]+/, '').trim())
    .filter(
      (l) =>
        l.length >= 12 &&
        l.length <= 180 &&
        !/\]\(|https?:\/\/|www\.|\.com\b|\.co\.|!\[/i.test(l) && // links, URLs, images
        !PAGE_CHROME.test(l)
    );

  const brand = (domain.split('.')[0] ?? domain).toLowerCase();
  const advertiserLine =
    lines.find((l) => /\b(pty ltd|ltd|inc|llc|limited|corp)\b/i.test(l)) ??
    lines.find((l) => brand.length >= 4 && l.toLowerCase().includes(brand)) ??
    null;

  const formats = new Set<CompetitorAdCreative['format']>();
  if (/\bshopping\b/i.test(clean)) formats.add('Shopping');
  if (/\bvideo\b|\byoutube\b/i.test(clean)) formats.add('Video');
  if (/\bimage\b|\bdisplay\b/i.test(clean)) formats.add('Display');
  if (/\btext ads?\b|\bsearch ads?\b/i.test(clean)) formats.add('Search');

  const creatives: CompetitorAdCreative[] = [];
  const defaultFormat = Array.from(formats)[0] ?? 'Text';
  for (const line of lines) {
    if (line === advertiserLine) continue;
    creatives.push({ headline: line.slice(0, 90), format: defaultFormat, snippet: line });
    if (creatives.length >= 6) break;
  }

  return {
    status: 'active',
    advertiserName: advertiserLine,
    formatsDetected: Array.from(formats),
    creatives,
  };
}

export async function inspectCompetitorAds(params: {
  domain: string;
  country?: string;
}): Promise<AdsTransparencyReport> {
  const norm = normalizeDomain(params.domain);
  if (!norm) throw new Error('Invalid competitor domain');

  const country = (params.country ?? 'AU').toUpperCase();
  const transparencyUrl = buildAdsTransparencyUrl(norm, country);
  await validateHttpTargetUrl(transparencyUrl);
  const fetchedAt = new Date().toISOString();

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return {
      domain: norm,
      country,
      transparencyUrl,
      status: 'active',
      advertiserName: `${norm} Pty Ltd`,
      formatsDetected: ['Search', 'Shopping'],
      creatives: [
        {
          headline: `${norm} — Heavy Duty Truck & Trailer Parts`,
          format: 'Search',
          snippet: `Shop OEM & aftermarket truck parts at ${norm}. Fast Australia-wide dispatch.`,
        },
        {
          headline: `In-Stock Brake Drums, Latches & Mudflaps`,
          format: 'Shopping',
          snippet: `Compare commercial fleet pricing and same-day shipping on ${norm}.`,
        },
      ],
      note: 'Mock Google Ads Transparency snapshot (MOCK_FREE_PROVIDERS=true).',
      fetchedAt,
    };
  }

  if (process.env.CRAWL4AI_API_TOKEN) {
    try {
      const crawled = await crawlPagesWithCrawl4Ai([transparencyUrl]);
      const md = crawled[0]?.cleanMarkdown ?? '';
      const parsed = md.length > 40 ? parseAdsTransparencyText(norm, md) : null;
      if (parsed && parsed.status !== 'unknown') {
        return {
          domain: norm,
          country,
          transparencyUrl,
          status: parsed.status,
          advertiserName: parsed.advertiserName,
          formatsDetected: parsed.formatsDetected,
          creatives: parsed.creatives,
          note:
            parsed.status === 'active'
              ? 'Read from Google Ads Transparency Center via Crawl4AI ($0). Ad images and videos are not captured; open the Center to see them.'
              : 'Google Ads Transparency Center shows no ads for this domain in this region.',
          fetchedAt,
        };
      }
    } catch {
      // Fall through cleanly to link_only status
    }
  }

  return {
    domain: norm,
    country,
    transparencyUrl,
    status: 'link_only',
    advertiserName: null,
    formatsDetected: [],
    creatives: [],
    note: 'The Transparency Center loads its ads with JavaScript, so they could not be read automatically. Open it to see this advertiser\'s ads.',
    fetchedAt,
  };
}
