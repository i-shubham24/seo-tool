export const PAID_COST_ESTIMATES_MICRO_USD = {
  dataforseo_serp_standard_per_10: 600,
  dataforseo_labs_domain_intersection: 10_000,
  dataforseo_labs_ranked_keywords: 10_000,
  dataforseo_labs_keyword_suggestions: 10_000,
  dataforseo_backlinks_summary: 20_000,
  dataforseo_backlinks_intersection: 20_000,
  serper_search: 1_000,
  /** Google Maps via Serper: 3 credits per call. */
  serper_maps: 3_000,
  /** Moz API site metrics: one row on the cheapest paid plan (≈ $0.004–0.01); override with MOZ_ROW_COST_MICRO_USD. */
  moz_site_metrics: 5_000,
} as const;

/**
 * DataForSEO Labs / Backlinks Live prices for the competitor and backlink intel pages
 * (account price list, Dec 2026). Used only for the budget pre-check; the ledger records
 * the cost DataForSEO returns.
 */
export const INTEL_PRICES_MICRO_USD = {
  labsRequest: 12_000,
  labsRow: 120,
  labsHistoryRequest: 120_000,
  labsHistoryRow: 1_200,
  backlinksRequest: 24_000,
  backlinksRow: 36,
} as const;

export function estimateLabsCost(rows: number, historical = false): number {
  const p = INTEL_PRICES_MICRO_USD;
  return historical
    ? p.labsHistoryRequest + rows * p.labsHistoryRow
    : p.labsRequest + rows * p.labsRow;
}

export function estimateBacklinksCost(rows: number): number {
  return INTEL_PRICES_MICRO_USD.backlinksRequest + rows * INTEL_PRICES_MICRO_USD.backlinksRow;
}

export function estimateDataForSeoSerpCost(depth: number): number {
  const pages = Math.max(1, Math.ceil(depth / 10));
  return pages * PAID_COST_ESTIMATES_MICRO_USD.dataforseo_serp_standard_per_10;
}

export function resolveLedgerMicroUsd(params: {
  costUsd?: number;
  fallbackMicroUsd: number;
  isSandbox: boolean;
}): number {
  if (params.isSandbox) return 0;
  if (typeof params.costUsd === 'number' && params.costUsd >= 0) {
    return Math.round(params.costUsd * 1_000_000);
  }
  return params.fallbackMicroUsd;
}
