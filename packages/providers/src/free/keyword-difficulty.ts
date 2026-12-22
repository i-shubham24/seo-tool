import { normalizeDomain } from '../normalize.js';

/**
 * Keyword difficulty (0–100) computed from the live top 10, with no paid data:
 * how strong are the domains Google already ranks for this keyword?
 *
 *  - Authority per result: OpenPageRank (0–10, free) or Moz DA / 10 when available.
 *  - Position-weighted average: #1 counts most (weights 1.0 → 0.55).
 *  - Scaled to 0–100, then nudged down when weak or unknown sites (forums, small
 *    businesses) hold top-10 spots, because those are the openings a new page can take.
 *
 * Methodology mirrors how Ahrefs/Semrush describe KD (strength of the current top 10),
 * but on open authority data, so scores are comparable within this tool, not to theirs.
 */
const WEIGHTS = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55];
const WEAK_HOSTS = /(reddit\.com|quora\.com|facebook\.com|gumtree\.com\.au|pinterest\.|tiktok\.com|medium\.com|blogspot\.|wordpress\.com)$/;

export interface DifficultyInput {
  /** Organic results in rank order. */
  results: Array<{ rank: number; url: string }>;
  /** Normalized domain → authority on a 0–10 scale. Missing = unknown. */
  authority: Map<string, number>;
}

export interface DifficultyResult {
  score: number;
  label: 'Very easy' | 'Easy' | 'Possible' | 'Hard' | 'Very hard';
  /** How many of the top 10 had an authority value (confidence). */
  coverage: number;
  topDomains: Array<{ domain: string; rank: number; authority: number | null }>;
}

export function domainOfUrl(url: string): string | null {
  try {
    return normalizeDomain(new URL(url).hostname);
  } catch {
    return null;
  }
}

/** Exact host first, then its parent (en.wikipedia.org → wikipedia.org, shop.x.com.au → x.com.au). */
function lookupAuthority(map: Map<string, number>, domain: string): number | undefined {
  if (map.has(domain)) return map.get(domain);
  const labels = domain.split('.');
  const secondLevel = /^(com|net|org|gov|edu|co|ac)$/.test(labels.at(-2) ?? '') && (labels.at(-1)?.length ?? 0) === 2;
  const minLabels = secondLevel ? 3 : 2;
  for (let i = 1; labels.length - i >= minLabels; i++) {
    const parent = labels.slice(i).join('.');
    if (map.has(parent)) return map.get(parent);
  }
  return undefined;
}

export function difficultyLabel(score: number): DifficultyResult['label'] {
  if (score < 15) return 'Very easy';
  if (score < 30) return 'Easy';
  if (score < 50) return 'Possible';
  if (score < 70) return 'Hard';
  return 'Very hard';
}

export function estimateKeywordDifficulty(input: DifficultyInput): DifficultyResult | null {
  const top = [...input.results].sort((a, b) => a.rank - b.rank).slice(0, 10);
  if (top.length < 3) return null;

  let weighted = 0;
  let weightSum = 0;
  let coverage = 0;
  let weakSpots = 0;
  const topDomains: DifficultyResult['topDomains'] = [];

  top.forEach((r, i) => {
    const domain = domainOfUrl(r.url);
    const w = WEIGHTS[i] ?? 0.5;
    const known = domain ? lookupAuthority(input.authority, domain) : undefined;
    const isWeakHost = domain ? WEAK_HOSTS.test(domain) : false;
    // Unknown authority counts as a low-authority site (2/10) in the average; the
    // coverage check below refuses to score when too much of the top 10 is unknown.
    const authority = known ?? 2;
    if (known !== undefined) coverage += 1;
    // Forums / marketplaces / UGC in the top 10 are openings; small business sites are
    // not penalised here (on the OpenPageRank scale most of them sit below 3 anyway).
    if (isWeakHost) weakSpots += 1;
    weighted += w * Math.min(10, Math.max(0, authority));
    weightSum += w;
    topDomains.push({ domain: domain ?? r.url, rank: r.rank, authority: known ?? null });
  });

  // Without authority data for at least half the top 10 the score would only reflect
  // missing data, so report "unknown" instead of a misleading "very easy".
  if (coverage < Math.ceil(top.length / 2)) return null;

  let score = (weighted / weightSum) * 10;
  // Each forum/UGC result in the top 10 lowers difficulty a little (max −10).
  score -= Math.min(10, weakSpots * 2.5);
  score = Math.round(Math.min(100, Math.max(0, score)));

  return { score, label: difficultyLabel(score), coverage, topDomains };
}
