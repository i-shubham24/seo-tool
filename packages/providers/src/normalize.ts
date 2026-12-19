import { createHash } from 'node:crypto';

/**
 * Normalizes a URL or domain string to its lowercase root host
 * without scheme, `www.`, path, query, or port.
 * Example: `https://WWW.Example.com:8443/blog` -> `example.com`
 */
export function normalizeDomain(input: string): string {
  const trimmed = input.trim().toLowerCase();
  const withoutScheme = trimmed.replace(/^https?:\/\//, '');
  const hostAndPort = withoutScheme.split('/')[0]?.split('?')[0] ?? '';
  const hostOnly = hostAndPort.split(':')[0] ?? '';
  return hostOnly.replace(/^www\./, '');
}

/**
 * Normalizes a keyword string by trimming and collapsing whitespace.
 */
export function normalizeKeyword(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Produces a 64-char SHA-256 hex key matching `03_DATABASE_SCHEMA.sql`.
 */
export function sha256Hex(parts: Array<string | number>): string {
  return createHash('sha256')
    .update(parts.map(String).join(':'))
    .digest('hex');
}

export function domainCacheHash(normalizedDomain: string, country = 'US'): string {
  return sha256Hex([normalizedDomain.toLowerCase(), country.toUpperCase()]);
}

export function keywordCacheHash(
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
