import { z } from 'zod';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { CircuitOpenError } from '../errors.js';
import { fetchWithRetry } from '../http.js';
import openSerpFixture from '../../test/fixtures/openserp-search.json' with { type: 'json' };

const RawOpenSerpItemSchema = z
  .object({
    rank: z.number().int().positive(),
    url: z.string().url(),
    title: z.string(),
    description: z.string().optional(),
    snippet: z.string().optional(),
    domain: z.string().optional(),
  })
  .passthrough();

/**
 * Normalises OpenSERP v1/v2 items: v2.1 returns `snippet` (not `description`) and wraps
 * Google results in opaque `google.com/goto?url=<token>` redirects. Rank tracking and
 * citation matching need the real site, so a redirect is replaced by its `domain`.
 */
export function normalizeOpenSerpItem(raw: z.infer<typeof RawOpenSerpItemSchema>) {
  let url = raw.url;
  try {
    const u = new URL(raw.url);
    const isGoogleRedirect = /(^|\.)google\.[a-z.]+$/i.test(u.hostname) && /^\/(goto|url)$/.test(u.pathname);
    if (isGoogleRedirect) {
      const target = u.searchParams.get('q') ?? u.searchParams.get('url') ?? '';
      if (/^https?:\/\//i.test(target)) url = target;
      else if (raw.domain) url = `https://${raw.domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}/`;
    }
  } catch {
    // keep the original URL
  }
  return { rank: raw.rank, url, title: raw.title, description: raw.description ?? raw.snippet ?? '' };
}

export const OpenSerpResultItemSchema = RawOpenSerpItemSchema.transform(normalizeOpenSerpItem);

export const OpenSerpSearchResponseSchema = z.object({
  results: z.array(OpenSerpResultItemSchema).default([]),
});

export const OpenSerpExtractItemSchema = z.object({
  url: z.string().url(),
  title: z.string().optional().nullable(),
  markdown: z.string().optional().nullable(),
  error: z.string().optional().nullable(),
});

export const OpenSerpExtractBatchResponseSchema = z.object({
  results: z.array(OpenSerpExtractItemSchema).default([]),
});

export type OpenSerpResultItem = z.infer<typeof OpenSerpResultItemSchema>;
export type OpenSerpExtractItem = z.infer<typeof OpenSerpExtractItemSchema>;

export interface CircuitBreakerStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, exFlag: 'EX', ttlSeconds: number): Promise<unknown>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

const CIRCUIT_KEY = 'cb:openserp:google';
const FAILURES_KEY = 'cb:openserp:google:failures';
const CIRCUIT_OPEN_TTL_SECONDS = 21_600; // 6 hours
const MAX_CONSECUTIVE_FAILURES = 3;
const OPENSERP_TIMEOUT_MS = 45_000;

let lastOpenSerpCallMs = 0;

async function paceOpenSerp(): Promise<void> {
  const paceMs =
    process.env.OPENSERP_PACE_MS !== undefined
      ? Number(process.env.OPENSERP_PACE_MS)
      : process.env.NODE_ENV === 'test'
        ? 0
        : 4_000;

  if (paceMs <= 0) return;
  const elapsed = Date.now() - lastOpenSerpCallMs;
  if (elapsed < paceMs) {
    await new Promise((r) => setTimeout(r, paceMs - elapsed));
  }
  lastOpenSerpCallMs = Date.now();
}

function looksLikeCaptchaOrBlock(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('captcha') ||
    lower.includes('unusual traffic') ||
    lower.includes('/sorry/')
  );
}

async function recordFailure(store?: CircuitBreakerStore): Promise<never> {
  if (store) {
    const count = await store.incr(FAILURES_KEY);
    await store.expire(FAILURES_KEY, CIRCUIT_OPEN_TTL_SECONDS);
    if (count >= MAX_CONSECUTIVE_FAILURES) {
      await store.set(CIRCUIT_KEY, 'open', 'EX', CIRCUIT_OPEN_TTL_SECONDS);
      throw new CircuitOpenError(
        CIRCUIT_KEY,
        `OpenSERP tripped after ${count} consecutive failures (open for 6h)`
      );
    }
  }
  throw new Error('OpenSERP request failed');
}

export async function isOpenSerpCircuitOpen(
  store?: CircuitBreakerStore
): Promise<boolean> {
  if (process.env.OPENSERP_ENABLED === 'false') return true;
  if (!store) return false;
  const val = await store.get(CIRCUIT_KEY);
  return val === 'open';
}

export async function searchOpenSerpGoogle(params: {
  query: string;
  depth?: number;
  country?: string;
  language?: string;
  circuitStore?: CircuitBreakerStore;
}): Promise<OpenSerpResultItem[]> {
  if (process.env.OPENSERP_ENABLED === 'false') {
    throw new CircuitOpenError(CIRCUIT_KEY, 'OpenSERP is disabled via env');
  }

  if (params.circuitStore) {
    const state = await params.circuitStore.get(CIRCUIT_KEY);
    if (state === 'open') {
      throw new CircuitOpenError(CIRCUIT_KEY);
    }
  }

  await paceOpenSerp();

  if (process.env.MOCK_SIDECARS === 'true') {
    if (process.env.MOCK_OPENSERP_CAPTCHA === 'true') {
      return recordFailure(params.circuitStore);
    }
    const parsed = OpenSerpSearchResponseSchema.parse(openSerpFixture);
    if (parsed.results.length === 0) {
      return recordFailure(params.circuitStore);
    }
    if (params.circuitStore) {
      await params.circuitStore.del(FAILURES_KEY);
    }
    return parsed.results.slice(0, params.depth ?? 20);
  }

  const baseUrl = (process.env.OPENSERP_BASE_URL ?? 'http://openserp:7000').replace(
    /\/+$/,
    ''
  );
  const queryParams = new URLSearchParams({
    text: params.query,
    limit: String(params.depth ?? 20),
    region: (params.country ?? 'US').toUpperCase(),
    lang: (params.language ?? 'en').toLowerCase(),
  });

  try {
    const res = await fetchWithRetry(
      `${baseUrl}/google/search?${queryParams.toString()}`,
      { method: 'GET' },
      { timeoutMs: OPENSERP_TIMEOUT_MS, maxRetries: 1 }
    );
    const rawText = await res.text();
    if (looksLikeCaptchaOrBlock(rawText)) {
      return recordFailure(params.circuitStore);
    }

    const rawJson = JSON.parse(rawText);
    const parsed = OpenSerpSearchResponseSchema.parse(
      Array.isArray(rawJson) ? { results: rawJson } : rawJson
    );

    if (parsed.results.length === 0) {
      return recordFailure(params.circuitStore);
    }

    if (params.circuitStore) {
      await params.circuitStore.del(FAILURES_KEY);
    }
    return parsed.results;
  } catch (err) {
    if (err instanceof CircuitOpenError) throw err;
    return recordFailure(params.circuitStore);
  }
}

export async function extractOpenSerpBatch(
  rawUrls: string[]
): Promise<OpenSerpExtractItem[]> {
  if (rawUrls.length === 0) return [];
  if (rawUrls.length > 20) {
    throw new Error('OpenSERP /extract/batch accepts at most 20 URLs per call');
  }

  const validatedUrls = await Promise.all(
    rawUrls.map((u) => validateHttpTargetUrl(u))
  );

  if (process.env.MOCK_SIDECARS === 'true') {
    return validatedUrls.map((url) => ({
      url,
      title: `Extracted Title for ${url}`,
      markdown: `# Page Extract\n\nContent extracted cleanly from ${url}.`,
      error: null,
    }));
  }

  const baseUrl = (process.env.OPENSERP_BASE_URL ?? 'http://openserp:7000').replace(
    /\/+$/,
    ''
  );
  const res = await fetchWithRetry(
    `${baseUrl}/extract/batch`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls: validatedUrls }),
    },
    { timeoutMs: OPENSERP_TIMEOUT_MS, maxRetries: 1 }
  );

  const rawJson = await res.json();
  const parsed = OpenSerpExtractBatchResponseSchema.parse(
    Array.isArray(rawJson) ? { results: rawJson } : rawJson
  );
  return parsed.results;
}
