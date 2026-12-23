import { normalizeAuditUrl } from './audit/url-fingerprint.js';
import { normalizeDomain, normalizeKeyword, sha256Hex } from './normalize.js';

export function keywordHash(
  keyword: string,
  country = 'US',
  language = 'en'
): string {
  return sha256Hex([
    normalizeKeyword(keyword),
    country.toUpperCase(),
    language.toLowerCase(),
  ]);
}

export function keywordExpansionHash(
  seedKeyword: string,
  country = 'US',
  language = 'en',
  maxResults = 100
): string {
  return sha256Hex([
    'expand',
    normalizeKeyword(seedKeyword),
    country.toUpperCase(),
    language.toLowerCase(),
    maxResults,
  ]);
}

export function domainHash(normalizedDomain: string, country = 'US'): string {
  return sha256Hex([
    normalizeDomain(normalizedDomain),
    country.toUpperCase(),
  ]);
}

export function serpHash(
  query: string,
  country = 'US',
  language = 'en',
  device: 'desktop' | 'mobile' = 'desktop',
  depth = 20,
  /** City-level location; omitted from the key when unset so country-level hashes stay stable. */
  locationName?: string | null
): string {
  const parts: Array<string | number> = [
    normalizeKeyword(query),
    country.toUpperCase(),
    language.toLowerCase(),
    device,
    depth,
  ];
  const loc = locationName?.trim().toLowerCase();
  if (loc) parts.push(`loc=${loc}`);
  return sha256Hex(parts);
}

export function pageScrapeHash(rawUrl: string): string {
  let canonical: string;
  try {
    canonical = normalizeAuditUrl(rawUrl);
  } catch {
    canonical = rawUrl.trim();
  }
  return sha256Hex([canonical]);
}

export function competitorGapHash(
  gapType: 'keyword_intersection' | 'backlink_intersection' | 'broken_link_prospects',
  domainA: string,
  domainB: string,
  country = 'US',
  language = 'en',
  rowLimit = 100
): string {
  return sha256Hex([
    gapType,
    normalizeDomain(domainA),
    normalizeDomain(domainB),
    country.toUpperCase(),
    language.toLowerCase(),
    rowLimit,
  ]);
}
