import { z } from 'zod';
import { normalizeDomain } from '@seo/providers';

export const onboardProjectSchema = z.object({
  organizationId: z.string().min(1).optional(),
  newClient: z.boolean().default(false),
  name: z.string().trim().min(2).max(120),
  domain: z.string().trim().min(3).max(253),
  targetCountry: z.string().trim().length(2).toUpperCase().default('AU'),
  targetLanguage: z.string().trim().min(2).max(10).default('en'),
  seedKeyword: z.string().trim().max(120).optional(),
  competitorDomains: z.array(z.string().trim().min(3).max(253)).max(5).optional(),
  discoverCompetitors: z.boolean().default(true),
  runAudit: z.boolean().default(true),
  runLighthouse: z.boolean().default(true),
});

const EXCLUDED_SERP_DOMAINS = new Set([
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'twitter.com',
  'x.com',
  'wikipedia.org',
  'reddit.com',
  'pinterest.com',
  'tiktok.com',
  'amazon.com',
  'amazon.com.au',
  'ebay.com',
  'ebay.com.au',
  'yellowpages.com.au',
  'truelocal.com.au',
  'yelp.com',
  'google.com',
]);

export function extractCompetitorHostsFromSerp(
  urls: string[],
  clientNormalizedDomain: string,
  maxCount = 5
): string[] {
  const clientClean = clientNormalizedDomain.toLowerCase().replace(/^www\./, '');
  const found: string[] = [];
  const seen = new Set<string>([clientClean]);

  for (const rawUrl of urls) {
    if (found.length >= maxCount) break;
    try {
      const host = normalizeDomain(new URL(rawUrl).hostname);
      if (!host || seen.has(host)) continue;
      if (
        EXCLUDED_SERP_DOMAINS.has(host) ||
        Array.from(EXCLUDED_SERP_DOMAINS).some((d) => host.endsWith(`.${d}`))
      ) {
        continue;
      }
      seen.add(host);
      found.push(host);
    } catch {
      // skip invalid URLs
    }
  }
  return found;
}
