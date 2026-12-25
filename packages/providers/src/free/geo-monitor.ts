import { z } from 'zod';
import { validateHttpTargetUrl } from '../audit/validate-target.js';
import { fetchWithRetry } from '../http.js';
import { normalizeDomain, sha256Hex } from '../normalize.js';
import {
  isOpenSerpCircuitOpen,
  searchOpenSerpGoogle,
  type CircuitBreakerStore,
} from '../sidecars/openserp.js';

export const GeoEngineSchema = z.enum([
  'google_aio',
  'gemini',
  'claude',
  'perplexity',
]);
export type GeoEngine = z.infer<typeof GeoEngineSchema>;

export const GeoSentimentSchema = z.enum(['positive', 'neutral', 'negative']);

export const GeoPromptCheckResultSchema = z.object({
  engine: GeoEngineSchema,
  brandMentioned: z.boolean(),
  citationUrls: z.array(z.string()),
  competitorMentions: z.array(z.string()),
  sentiment: GeoSentimentSchema,
  excerpt: z.string(),
  estimatedCostMicroUsd: z.number().int().nonnegative(),
});
export type GeoPromptCheckResult = z.infer<typeof GeoPromptCheckResultSchema>;

export const CompetitorSnapshotResultSchema = z.object({
  watchUrl: z.string().url(),
  contentHash: z.string().length(64),
  pageTitle: z.string().nullable(),
  h1Text: z.string().nullable(),
  wordCount: z.number().int().nonnegative(),
  changedFromPrev: z.boolean(),
  diffSummary: z.string(),
});
export type CompetitorSnapshotResult = z.infer<
  typeof CompetitorSnapshotResultSchema
>;

export function computeCompetitorHtmlSnapshot(params: {
  watchUrl: string;
  html: string;
  previousHash?: string | null;
  previousTitle?: string | null;
  previousWordCount?: number | null;
}): CompetitorSnapshotResult {
  const titleMatch = params.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const h1Match = params.html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);

  const pageTitle = titleMatch?.[1]
    ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 200)
    : null;
  const h1Text = h1Match?.[1]
    ? h1Match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
    : null;

  const visibleText = params.html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = visibleText ? visibleText.split(' ').filter(Boolean) : [];
  const wordCount = words.length;
  const contentHash = sha256Hex([pageTitle ?? '', h1Text ?? '', visibleText]);

  const diffs: string[] = [];
  if (params.previousHash && params.previousHash !== contentHash) {
    if (params.previousTitle && params.previousTitle !== pageTitle) {
      diffs.push(`Title changed ("${params.previousTitle}" -> "${pageTitle ?? 'none'}")`);
    }
    if (
      typeof params.previousWordCount === 'number' &&
      Math.abs(wordCount - params.previousWordCount) >= 15
    ) {
      const delta = wordCount - params.previousWordCount;
      diffs.push(`Word count ${delta > 0 ? `+${delta}` : delta} (${params.previousWordCount} -> ${wordCount})`);
    }
    if (diffs.length === 0) {
      diffs.push('Page copy or structure hash changed since last check.');
    }
  }

  const changedFromPrev = Boolean(
    params.previousHash && params.previousHash !== contentHash
  );

  return CompetitorSnapshotResultSchema.parse({
    watchUrl: params.watchUrl,
    contentHash,
    pageTitle,
    h1Text,
    wordCount,
    changedFromPrev,
    diffSummary: changedFromPrev
      ? diffs.join(' · ')
      : params.previousHash
        ? 'No content change detected'
        : 'Baseline snapshot captured',
  });
}

function buildMockGeoEvaluation(params: {
  promptText: string;
  brandDomain: string;
  competitorDomains: string[];
  engine: GeoEngine;
}): GeoPromptCheckResult {
  const brandNorm = normalizeDomain(params.brandDomain);
  const hashNum = parseInt(sha256Hex([params.promptText, params.engine]).slice(0, 4), 16);
  const brandMentioned = hashNum % 3 !== 0; // ~67% realistic brand mention distribution across prompts/engines
  const competitorMentions = params.competitorDomains
    .map(normalizeDomain)
    .filter((_, idx) => (hashNum + idx) % 2 === 0)
    .slice(0, 3);

  const citationUrls = brandMentioned
    ? [`https://${brandNorm}/`, ...(competitorMentions[0] ? [`https://${competitorMentions[0]}/`] : [])]
    : competitorMentions.map((d) => `https://${d}/`);

  const sentiment = brandMentioned ? 'positive' : 'neutral';
  const excerpt = brandMentioned
    ? `Response for "${params.promptText}" cites ${brandNorm} among top recommended providers.`
    : `Response for "${params.promptText}" highlights ${competitorMentions[0] ?? 'competing clinics'} without citing ${brandNorm}.`;

  return GeoPromptCheckResultSchema.parse({
    engine: params.engine,
    brandMentioned,
    citationUrls,
    competitorMentions,
    sentiment,
    excerpt,
    estimatedCostMicroUsd: 0,
  });
}

/**
 * Evaluates a buyer-intent prompt on Google AIO / Answer Engines ($0 SERP citation check or deterministic mock).
 */
/** Thrown when an engine cannot be checked for real (not configured, API error). Never faked. */
export class GeoEngineUnavailableError extends Error {
  constructor(
    public readonly engine: GeoEngine,
    message: string
  ) {
    super(message);
    this.name = 'GeoEngineUnavailableError';
  }
}

/** Rough per-check cost for the ledger (grounded search is billed per request beyond free tiers). */
const GEO_COST_MICRO_USD: Record<GeoEngine, number> = {
  google_aio: 0,
  gemini: 1_000,
  claude: 15_000,
  perplexity: 6_000,
};

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Brand / competitor detection over the answer text, cited URLs and cited source titles. */
export function analyzeGeoAnswer(params: {
  engine: GeoEngine;
  answerText: string;
  citations: Array<{ url: string; title?: string }>;
  brandDomain: string;
  brandName?: string;
  competitorDomains: string[];
  costMicroUsd: number;
}): GeoPromptCheckResult {
  const brand = normalizeDomain(params.brandDomain);
  const brandRoot = brand.split('.')[0] ?? brand;
  const text = params.answerText.toLowerCase();
  const citedHosts = params.citations.map((c) => hostOf(c.url)).filter(Boolean) as string[];
  const citedTitles = params.citations.map((c) => (c.title ?? '').toLowerCase());
  const inText = (needle: string) => Boolean(needle) && text.includes(needle.toLowerCase());
  const matchesHost = (d: string) =>
    citedHosts.some((h) => h === d || h.endsWith(`.${d}`)) || citedTitles.some((t) => t.includes(d));

  const brandMentioned =
    inText(brand) ||
    (params.brandName ? inText(params.brandName) : false) ||
    matchesHost(brand) ||
    (brandRoot.length >= 5 && inText(brandRoot));
  const competitorMentions = params.competitorDomains
    .map(normalizeDomain)
    .filter((d) => inText(d) || matchesHost(d) || inText(d.split('.')[0] ?? d))
    .slice(0, 10);

  let sentiment: z.infer<typeof GeoSentimentSchema> = 'neutral';
  if (brandMentioned) {
    const window = (() => {
      const needles = [brand, params.brandName?.toLowerCase(), brandRoot].filter(Boolean) as string[];
      const idx = needles.map((n) => text.indexOf(n)).find((i) => i >= 0) ?? -1;
      return idx >= 0 ? text.slice(Math.max(0, idx - 200), idx + 300) : text;
    })();
    if (/\b(avoid|complain|complaints|poor|scam|worst|unreliable|bad reviews?)\b/.test(window)) sentiment = 'negative';
    else if (/\b(best|top|recommended|trusted|reliable|leading|great|excellent|popular)\b/.test(window)) sentiment = 'positive';
  }

  const excerpt = params.answerText.replace(/\s+/g, ' ').trim().slice(0, 600) || 'Empty answer';
  return GeoPromptCheckResultSchema.parse({
    engine: params.engine,
    brandMentioned,
    citationUrls: [...new Set(params.citations.map((c) => c.url))].slice(0, 10),
    competitorMentions,
    sentiment,
    excerpt,
    estimatedCostMicroUsd: params.costMicroUsd,
  });
}

function geoUserPrompt(promptText: string, country?: string, language?: string): string {
  const where = country ? ` The user is in ${country.toUpperCase()}.` : '';
  const lang = language && language !== 'en' ? ` Answer in language code "${language}".` : '';
  return `${promptText}${where}${lang} Recommend specific businesses or websites where relevant, and cite your sources.`;
}

async function geminiGenerate(model: string, key: string, prompt: string, grounded: boolean) {
  const res = await fetchWithRetry(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        ...(grounded ? { tools: [{ google_search: {} }] } : {}),
      }),
    },
    // 429/503 ("high demand") are retried with backoff by fetchWithRetry.
    { timeoutMs: 60_000, maxRetries: 2 }
  );
  return (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> };
    }>;
  };
}

/**
 * Gemini with Google Search grounding (live citations). If the key has no grounding quota,
 * falls back to a plain Gemini answer: still a real answer from the model, without citations.
 */
async function askGemini(prompt: string): Promise<{ text: string; citations: Array<{ url: string; title?: string }> }> {
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (!key) throw new GeoEngineUnavailableError('gemini', 'GOOGLE_GENERATIVE_AI_API_KEY is not set');
  const model = process.env.GEO_GEMINI_MODEL?.trim() || process.env.AI_MODEL_FAST?.trim() || 'gemini-3.1-flash-lite';
  let body;
  let grounded = true;
  try {
    body = await geminiGenerate(model, key, prompt, true);
  } catch (err) {
    const quota = err instanceof Error && /HTTP 429|quota/i.test(err.message);
    if (!quota) throw err;
    grounded = false;
    body = await geminiGenerate(model, key, prompt, false);
  }
  const cand = body.candidates?.[0];
  const text = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('\n');
  const citations = (cand?.groundingMetadata?.groundingChunks ?? [])
    .map((c) => ({ url: c.web?.uri ?? '', title: c.web?.title }))
    .filter((c) => c.url);
  if (!text) throw new GeoEngineUnavailableError('gemini', 'Gemini returned an empty answer');
  return {
    text: grounded ? text : `[Gemini answer without live web search: grounding quota unavailable] ${text}`,
    citations,
  };
}

async function askClaude(prompt: string): Promise<{ text: string; citations: Array<{ url: string; title?: string }> }> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) throw new GeoEngineUnavailableError('claude', 'ANTHROPIC_API_KEY is not set');
  const model = process.env.GEO_CLAUDE_MODEL?.trim() || 'claude-haiku-5-5';
  const res = await fetchWithRetry(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3 }],
        messages: [{ role: 'user', content: prompt }],
      }),
    },
    { timeoutMs: 90_000, maxRetries: 1 }
  );
  const body = (await res.json()) as {
    content?: Array<{
      type: string;
      text?: string;
      citations?: Array<{ url?: string; title?: string }>;
      content?: Array<{ url?: string; title?: string }>;
    }>;
  };
  const blocks = body.content ?? [];
  const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n');
  const citations = blocks.flatMap((b) => [
    ...(b.citations ?? []),
    ...(b.type === 'web_search_tool_result' && Array.isArray(b.content) ? b.content : []),
  ])
    .map((c) => ({ url: c.url ?? '', title: c.title }))
    .filter((c) => c.url);
  if (!text) throw new GeoEngineUnavailableError('claude', 'Claude returned an empty answer');
  return { text, citations };
}

async function askPerplexity(prompt: string): Promise<{ text: string; citations: Array<{ url: string; title?: string }> }> {
  const key = process.env.PERPLEXITY_API_KEY?.trim();
  if (!key) throw new GeoEngineUnavailableError('perplexity', 'PERPLEXITY_API_KEY is not set');
  const res = await fetchWithRetry(
    'https://api.perplexity.ai/chat/completions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.GEO_PERPLEXITY_MODEL?.trim() || 'sonar',
        messages: [{ role: 'user', content: prompt }],
      }),
    },
    { timeoutMs: 60_000, maxRetries: 1 }
  );
  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    citations?: string[];
    search_results?: Array<{ url?: string; title?: string }>;
  };
  const text = body.choices?.[0]?.message?.content ?? '';
  const citations = [
    ...(body.search_results ?? []).map((r) => ({ url: r.url ?? '', title: r.title })),
    ...(body.citations ?? []).map((u) => ({ url: u })),
  ].filter((c) => c.url);
  if (!text) throw new GeoEngineUnavailableError('perplexity', 'Perplexity returned an empty answer');
  return { text, citations };
}

/**
 * Checks whether an AI answer engine mentions / cites the brand for a prompt.
 * Every engine makes a real call; when one cannot run it throws GeoEngineUnavailableError
 * instead of returning a made-up result. Sample data only when MOCK_FREE_PROVIDERS=true.
 */
export async function evaluateGeoPrompt(params: {
  promptText: string;
  brandDomain: string;
  brandName?: string;
  competitorDomains?: string[];
  country?: string;
  language?: string;
  engine: GeoEngine;
  circuitStore?: CircuitBreakerStore;
}): Promise<GeoPromptCheckResult> {
  const competitors = (params.competitorDomains ?? []).map(normalizeDomain);
  const brandNorm = normalizeDomain(params.brandDomain);

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return buildMockGeoEvaluation({
      promptText: params.promptText,
      brandDomain: brandNorm,
      competitorDomains: competitors,
      engine: params.engine,
    });
  }

  const common = {
    engine: params.engine,
    brandDomain: brandNorm,
    brandName: params.brandName,
    competitorDomains: competitors,
    costMicroUsd: GEO_COST_MICRO_USD[params.engine],
  };
  const prompt = geoUserPrompt(params.promptText, params.country, params.language);

  try {
    if (params.engine === 'google_aio') {
      if (await isOpenSerpCircuitOpen(params.circuitStore)) {
        throw new GeoEngineUnavailableError('google_aio', 'OpenSERP is temporarily paused after repeated failures');
      }
      const results = await searchOpenSerpGoogle({
        query: params.promptText,
        depth: 10,
        country: params.country ?? 'US',
        language: params.language ?? 'en',
        circuitStore: params.circuitStore,
      });
      if (results.length === 0) throw new GeoEngineUnavailableError('google_aio', 'Google returned no results');
      return analyzeGeoAnswer({
        ...common,
        answerText: results.map((r) => `${r.title}. ${r.description}`).join('\n'),
        citations: results.map((r) => ({ url: r.url, title: r.title })),
      });
    }
    const answer =
      params.engine === 'gemini'
        ? await askGemini(prompt)
        : params.engine === 'claude'
          ? await askClaude(prompt)
          : await askPerplexity(prompt);
    return analyzeGeoAnswer({ ...common, answerText: answer.text, citations: answer.citations });
  } catch (err) {
    if (err instanceof GeoEngineUnavailableError) throw err;
    throw new GeoEngineUnavailableError(params.engine, err instanceof Error ? err.message.slice(0, 300) : 'Request failed');
  }
}

/**
 * SSRF-guarded Competitor Page Snapshot & Diff Detector.
 */
export async function captureCompetitorPageSnapshot(params: {
  watchUrl: string;
  previousHash?: string | null;
  previousTitle?: string | null;
  previousWordCount?: number | null;
}): Promise<CompetitorSnapshotResult> {
  const safeUrl = await validateHttpTargetUrl(params.watchUrl, {
    skipDnsLookup: process.env.MOCK_FREE_PROVIDERS === 'true',
  });

  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    const versionTag = params.previousHash ? 'updated-2026-q4' : 'baseline-2026';
    const fakeHtml = `
      <html>
        <head><title>${
          params.previousHash ? 'Updated Service Pricing & Plans (2026)' : 'Service Pricing & Plans'
        }</title></head>
        <body>
          <h1>Transparent Service Packages</h1>
          <p>Compare starter, growth, and enterprise plans (${versionTag}). ${
            params.previousHash ? 'Includes new same-day consultation guarantee and financing breakdown.' : ''
          }</p>
        </body>
      </html>
    `;
    return computeCompetitorHtmlSnapshot({
      watchUrl: safeUrl,
      html: fakeHtml,
      previousHash: params.previousHash,
      previousTitle: params.previousTitle,
      previousWordCount: params.previousWordCount,
    });
  }

  const res = await fetchWithRetry(
    safeUrl,
    {
      headers: {
        Accept: 'text/html',
        'User-Agent': 'SEOAgencyPlatform/2.0 (ChangeRadar)',
      },
    },
    { timeoutMs: 12_000, maxRetries: 1, ssrfGuard: true }
  );

  if (!res.ok) {
    throw new Error(`Watch URL returned HTTP ${res.status}`);
  }

  const html = (await res.text()).slice(0, 600_000);
  return computeCompetitorHtmlSnapshot({
    watchUrl: safeUrl,
    html,
    previousHash: params.previousHash,
    previousTitle: params.previousTitle,
    previousWordCount: params.previousWordCount,
  });
}
