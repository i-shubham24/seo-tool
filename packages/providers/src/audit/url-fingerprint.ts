import { sha256Hex } from '../normalize.js';

/**
 * Normalizes a URL deterministically for crawl-to-crawl issue fingerprinting:
 * - Lowercases scheme and host
 * - Strips default ports (:80 for http, :443 for https)
 * - Strips #fragment
 * - Collapses duplicate slashes in pathname
 * - Removes trailing slash except on root `/`
 * - Sorts query parameters deterministically
 */
export function normalizeAuditUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();

  let port = parsed.port;
  if (
    (protocol === 'http:' && port === '80') ||
    (protocol === 'https:' && port === '443')
  ) {
    port = '';
  }

  let pathname = parsed.pathname.replace(/\/{2,}/g, '/');
  if (pathname === '') {
    pathname = '/';
  } else if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  const searchParams = Array.from(parsed.searchParams.entries()).sort(
    ([ak, av], [bk, bv]) => {
      if (ak !== bk) return ak.localeCompare(bk);
      return av.localeCompare(bv);
    }
  );
  const query = new URLSearchParams(searchParams).toString();

  const portSegment = port ? `:${port}` : '';
  const querySegment = query ? `?${query}` : '';
  return `${protocol}//${hostname}${portSegment}${pathname}${querySegment}`;
}

/**
 * Computes a deterministic 64-char SHA-256 fingerprint for an audit issue.
 */
export function computeIssueFingerprint(ruleId: string, rawUrl: string): string {
  const normRule = ruleId.trim().toLowerCase();
  let normUrl: string;
  try {
    normUrl = normalizeAuditUrl(rawUrl);
  } catch {
    normUrl = rawUrl.trim().toLowerCase();
  }
  return sha256Hex([normRule, normUrl]);
}
