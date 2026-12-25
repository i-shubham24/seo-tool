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

export function parseAdsTransparencyText(
  domain: string,
  text: string
): {
  status: 'active' | 'none_detected';
  advertiserName: string | null;
  formatsDetected: string[];
  creatives: CompetitorAdCreative[];
} {
  const clean = text.replace(/\r/g, '').trim();
  const lower = clean.toLowerCase();

  if (
    !clean ||
    lower.includes('no ads found') ||
    lower.includes('didn’t find any ads') ||
    lower.includes("didn't find any ads")
  ) {
    return {
      status: 'none_detected',
      advertiserName: null,
      formatsDetected: [],
      creatives: [],
    };
  }

  const formats = new Set<CompetitorAdCreative['format']>();
  if (/\bshopping\b/i.test(clean)) formats.add('Shopping');
  if (/\bvideo\b|\byoutube\b/i.test(clean)) formats.add('Video');
  if (/\bimage\b|\bdisplay\b/i.test(clean)) formats.add('Display');
  if (/\btext\b|\bsearch\b/i.test(clean)) formats.add('Search');
  if (formats.size === 0) formats.add('Search');

  const lines = clean
    .split('\n')
    .map((l) => l.replace(/^[#*\->\s]+/, '').trim())
    .filter(
      (l) =>
        l.length >= 12 &&
        l.length <= 180 &&
        !/^(ads transparency center|privacy|terms|help|sign in|cookie)/i.test(l)
    );

  const advertiserLine = lines.find(
    (l) =>
      /pty ltd|ltd|inc|llc|group|australia|parts|corp/i.test(l) ||
      l.toLowerCase().includes(domain.split('.')[0] ?? domain)
  );

  const creatives: CompetitorAdCreative[] = [];
  const defaultFormat = Array.from(formats)[0] ?? 'Search';
  for (const line of lines.slice(0, 12)) {
    if (line === advertiserLine) continue;
    creatives.push({
      headline: line.slice(0, 90),
      format: defaultFormat,
      snippet: line,
    });
    if (creatives.length >= 6) break;
  }

  return {
    status: creatives.length > 0 ? 'active' : 'none_detected',
    advertiserName: advertiserLine ?? null,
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
      if (md.length > 40) {
        const parsed = parseAdsTransparencyText(norm, md);
        return {
          domain: norm,
          country,
          transparencyUrl,
          status: parsed.status,
          advertiserName: parsed.advertiserName,
          formatsDetected: parsed.formatsDetected,
          creatives: parsed.creatives,
          note: 'Fetched via Crawl4AI from Google Ads Transparency Center ($0).',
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
    note: 'Open Google Ads Transparency Center directly or configure CRAWL4AI_API_TOKEN in web env for automated creative extraction.',
    fetchedAt,
  };
}
