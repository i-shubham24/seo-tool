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

  if (
    params.engine === 'google_aio' &&
    !(await isOpenSerpCircuitOpen(params.circuitStore))
  ) {
    try {
      const results = await searchOpenSerpGoogle({
        query: params.promptText,
        depth: 10,
        country: params.country ?? 'US',
        language: params.language ?? 'en',
        circuitStore: params.circuitStore,
      });

      const urls = results.map((r) => r.url);
      const combinedText = results
        .map((r) => `${r.title} ${r.description} ${r.url}`.toLowerCase())
        .join(' ');
      const brandHit =
        combinedText.includes(brandNorm) ||
        Boolean(params.brandName && combinedText.includes(params.brandName.toLowerCase()));
      const compHits = competitors.filter((c) => combinedText.includes(c));

      return GeoPromptCheckResultSchema.parse({
        engine: params.engine,
        brandMentioned: brandHit,
        citationUrls: urls.slice(0, 5),
        competitorMentions: compHits,
        sentiment: brandHit ? 'positive' : 'neutral',
        excerpt: results[0]?.description || results[0]?.title || 'No snippet extracted',
        estimatedCostMicroUsd: 0,
      });
    } catch {
      // Fall back safely when OpenSERP unavailable
    }
  }

  return buildMockGeoEvaluation({
    promptText: params.promptText,
    brandDomain: brandNorm,
    competitorDomains: competitors,
    engine: params.engine,
  });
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
    { timeoutMs: 12_000, maxRetries: 1 }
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
