import { InvalidAuditTargetError, validateHttpTargetUrl } from './audit/validate-target.js';

export interface FetchWithRetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  /**
   * For URLs that come from users or crawled sites: follow redirects by hand and re-check
   * every hop against internal/private addresses (a public page can redirect to
   * 169.254.169.254 or a Docker service). Leave off for fixed provider APIs.
   */
  ssrfGuard?: boolean | { skipDnsLookup?: boolean };
}

const MAX_SAFE_REDIRECTS = 5;

const CREDENTIAL_HEADER = /^(authorization|proxy-authorization|cookie)$|token|secret|api-?key/i;

function stripCredentialHeaders(headers: RequestInit['headers']): Headers {
  const out = new Headers(headers);
  for (const name of Array.from(out.keys())) {
    if (CREDENTIAL_HEADER.test(name)) out.delete(name);
  }
  return out;
}

/** fetch that follows up to 5 redirects itself, validating each target first. */
export async function fetchFollowingSafely(
  url: string,
  init: RequestInit = {},
  skipDnsLookup = false
): Promise<Response> {
  let current = await validateHttpTargetUrl(url, { skipDnsLookup });
  const firstOrigin = new URL(current).origin;
  let method = (init.method ?? 'GET').toUpperCase();
  let body = init.body;
  for (let hop = 0; ; hop++) {
    // Never carry credentials to a different site (same rule browsers apply).
    const headers =
      new URL(current).origin === firstOrigin ? init.headers : stripCredentialHeaders(init.headers);
    const res = await fetch(current, { ...init, headers, method, body, redirect: 'manual' });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return res;
    if (hop >= MAX_SAFE_REDIRECTS) {
      throw new InvalidAuditTargetError(`Too many redirects starting at ${url}`);
    }
    await res.body?.cancel().catch(() => undefined);
    current = await validateHttpTargetUrl(new URL(location, current).toString(), { skipDnsLookup });
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
      method = 'GET';
      body = undefined;
    }
  }
}

const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504]);
const NON_RETRYABLE_STATUS_CODES = new Set([400, 401, 402, 403, 404]);

export class ProviderHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
    public readonly bodyText: string
  ) {
    super(`HTTP ${status} from ${url}: ${bodyText.slice(0, 300)}`);
    this.name = 'ProviderHttpError';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes fetch with strict timeout and exponential backoff (`1s`, `3s`, `9s` + jitter)
 * on transient 429/502/503/504 responses. Never retries 400, 401, 402, 403, or 404.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: FetchWithRetryOptions = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 1_000;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = options.ssrfGuard
        ? await fetchFollowingSafely(
            url,
            { ...init, signal: controller.signal },
            typeof options.ssrfGuard === 'object' ? Boolean(options.ssrfGuard.skipDnsLookup) : false
          )
        : await fetch(url, {
            ...init,
            signal: controller.signal,
          });
      clearTimeout(timer);

      if (response.ok) {
        return response;
      }

      const bodyText = await response.text().catch(() => '');

      if (
        NON_RETRYABLE_STATUS_CODES.has(response.status) ||
        !RETRYABLE_STATUS_CODES.has(response.status) ||
        attempt === maxRetries
      ) {
        throw new ProviderHttpError(response.status, url, bodyText);
      }

      const backoff = baseDelayMs * Math.pow(3, attempt);
      const jitter = Math.floor(Math.random() * 250);
      await sleep(backoff + jitter);
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof ProviderHttpError || err instanceof InvalidAuditTargetError) {
        throw err; // blocked targets are never retried
      }
      lastError = err;
      if (attempt === maxRetries) {
        throw err;
      }
      const backoff = baseDelayMs * Math.pow(3, attempt);
      const jitter = Math.floor(Math.random() * 250);
      await sleep(backoff + jitter);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('fetchWithRetry failed');
}
