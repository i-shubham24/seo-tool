export interface FetchWithRetryOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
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
      const response = await fetch(url, {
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
      if (err instanceof ProviderHttpError) {
        throw err;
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
