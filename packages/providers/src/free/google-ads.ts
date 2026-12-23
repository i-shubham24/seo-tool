import { z } from 'zod';
import { fetchWithRetry } from '../http.js';

export const GoogleAdsCampaignRowSchema = z.object({
  campaignId: z.string(),
  name: z.string(),
  status: z.string(),
  impressions: z.number().int().nonnegative(),
  clicks: z.number().int().nonnegative(),
  costMicros: z.number().nonnegative(),
  costCurrency: z.number().nonnegative(),
  conversions: z.number().nonnegative(),
});

export type GoogleAdsCampaignRow = z.infer<typeof GoogleAdsCampaignRowSchema>;

const RawAccessibleCustomersSchema = z.object({
  resourceNames: z.array(z.string()).default([]),
});

const RawSearchStreamBatchSchema = z.array(
  z.object({
    results: z
      .array(
        z.object({
          campaign: z
            .object({
              id: z.union([z.string(), z.number()]).optional(),
              name: z.string().optional(),
              status: z.string().optional(),
            })
            .optional(),
          metrics: z
            .object({
              impressions: z.union([z.string(), z.number()]).optional(),
              clicks: z.union([z.string(), z.number()]).optional(),
              costMicros: z.union([z.string(), z.number()]).optional(),
              conversions: z.union([z.string(), z.number()]).optional(),
            })
            .optional(),
        })
      )
      .default([]),
  })
);

/** Google Ads REST version. v23–v26 are supported as of Dec 2026 (v18 is sunset). */
export function adsApiVersion(): string {
  const v = (process.env.GOOGLE_ADS_API_VERSION ?? '').trim();
  return /^v\d{2}$/.test(v) ? v : 'v26';
}

function getAdsConfig() {
  const developerToken = (process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? '').trim();
  const loginCustomerId = (process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID ?? '')
    .replace(/-/g, '')
    .trim();
  if (!developerToken) {
    throw new Error('GOOGLE_ADS_DEVELOPER_TOKEN is not configured.');
  }
  return { developerToken, loginCustomerId };
}

/**
 * Lists Google Ads customer IDs accessible by the connected OAuth account.
 * Note: Test Account tokens can query only test accounts until Basic Access is approved.
 */
export async function listGoogleAdsAccessibleCustomers(
  accessToken: string,
  apiVersion = adsApiVersion()
): Promise<string[]> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return ['1234567890'];
  }
  const { developerToken } = getAdsConfig();
  const res = await fetchWithRetry(
    `https://googleads.googleapis.com/${apiVersion}/customers:listAccessibleCustomers`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'developer-token': developerToken,
      },
    },
    { timeoutMs: 15_000, maxRetries: 1 }
  );
  const parsed = RawAccessibleCustomersSchema.parse(await res.json());
  return parsed.resourceNames.map((rn) => rn.replace(/^customers\//, ''));
}

/**
 * Fetches last-30-day campaign spend, impressions, clicks & conversions from Google Ads API.
 */
export async function fetchGoogleAdsCampaignSummary(params: {
  accessToken: string;
  customerId: string;
  apiVersion?: string;
}): Promise<GoogleAdsCampaignRow[]> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return [
      GoogleAdsCampaignRowSchema.parse({
        campaignId: '10001',
        name: 'Search — Truck Parts AU',
        status: 'ENABLED',
        impressions: 4200,
        clicks: 215,
        costMicros: 385_000_000,
        costCurrency: 385,
        conversions: 14,
      }),
    ];
  }

  const { developerToken, loginCustomerId } = getAdsConfig();
  const cleanCustomerId = params.customerId.replace(/-/g, '').trim();
  const version = params.apiVersion ?? adsApiVersion();
  const endpoint = `https://googleads.googleapis.com/${version}/customers/${cleanCustomerId}/googleAds:searchStream`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.accessToken}`,
    'developer-token': developerToken,
    'Content-Type': 'application/json',
  };
  if (loginCustomerId) {
    headers['login-customer-id'] = loginCustomerId;
  }

  const gaql =
    'SELECT campaign.id, campaign.name, campaign.status, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions ' +
    'FROM campaign WHERE segments.date DURING LAST_30_DAYS ORDER BY metrics.cost_micros DESC LIMIT 25';

  const res = await fetchWithRetry(
    endpoint,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: gaql }),
    },
    { timeoutMs: 20_000, maxRetries: 1 }
  );

  const batches = RawSearchStreamBatchSchema.parse(await res.json());
  const rows: GoogleAdsCampaignRow[] = [];
  for (const batch of batches) {
    for (const r of batch.results) {
      const costMicros = Number(r.metrics?.costMicros ?? 0);
      rows.push(
        GoogleAdsCampaignRowSchema.parse({
          campaignId: String(r.campaign?.id ?? ''),
          name: r.campaign?.name ?? 'Untitled campaign',
          status: r.campaign?.status ?? 'UNKNOWN',
          impressions: Math.round(Number(r.metrics?.impressions ?? 0)),
          clicks: Math.round(Number(r.metrics?.clicks ?? 0)),
          costMicros,
          costCurrency: Number((costMicros / 1_000_000).toFixed(2)),
          conversions: Number(r.metrics?.conversions ?? 0),
        })
      );
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Keyword Planner (KeywordPlanIdeaService). Free with any Google Ads account, but
// real volumes need a developer token with Basic or Standard access; Test access only
// works against test accounts. Accounts with no ad spend get bucketed volume ranges.
// ---------------------------------------------------------------------------
export class KeywordPlannerUnavailableError extends Error {}

/** Google Ads geo target constants for common markets. */
const GEO_TARGETS: Record<string, number> = {
  AU: 2036, US: 2840, GB: 2826, UK: 2826, CA: 2124, NZ: 2554, IN: 2356, IE: 2372,
  SG: 2702, ZA: 2710, AE: 2784, DE: 2276, FR: 2250, ES: 2724, IT: 2380, NL: 2528,
};
/** Language constants (English 1000 etc.). */
const LANGUAGES: Record<string, number> = { en: 1000, de: 1001, fr: 1002, es: 1003, it: 1004, nl: 1010, hi: 1023 };

const int = z.union([z.string(), z.number()]).transform((v) => Number(v)).pipe(z.number().finite());

const KeywordMetricsSchema = z
  .object({
    avgMonthlySearches: int.optional(),
    competition: z.string().optional(),
    competitionIndex: int.optional(),
    lowTopOfPageBidMicros: int.optional(),
    highTopOfPageBidMicros: int.optional(),
  })
  .passthrough();

const KeywordIdeasResponseSchema = z.object({
  results: z
    .array(
      z.object({
        text: z.string(),
        keywordIdeaMetrics: KeywordMetricsSchema.optional(),
        keywordMetrics: KeywordMetricsSchema.optional(),
      })
    )
    .default([]),
});

export interface PlannerKeyword {
  keyword: string;
  avgMonthlySearches: number | null;
  competition: string | null;
  competitionIndex: number | null;
  /** Midpoint of the top-of-page bid range, in the Ads account currency (micros). */
  cpcMicros: number | null;
}

export function plannerCustomerId(): string | null {
  const id = (process.env.GOOGLE_ADS_PLANNER_CUSTOMER_ID || process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '')
    .replace(/-/g, '')
    .trim();
  return /^\d{10}$/.test(id) ? id : null;
}

/** True when Keyword Planner can return real data (token + non-test access + customer id). */
export function isKeywordPlannerReady(): boolean {
  return Boolean(
    process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim() &&
      (process.env.GOOGLE_ADS_ACCESS_LEVEL ?? '').trim().toLowerCase() !== 'test' &&
      plannerCustomerId()
  );
}

function mapPlannerRow(r: z.infer<typeof KeywordIdeasResponseSchema>['results'][number]): PlannerKeyword {
  const m = r.keywordIdeaMetrics ?? r.keywordMetrics;
  const low = m?.lowTopOfPageBidMicros;
  const high = m?.highTopOfPageBidMicros;
  return {
    keyword: r.text.toLowerCase(),
    avgMonthlySearches: m?.avgMonthlySearches ?? null,
    competition: m?.competition ?? null,
    competitionIndex: m?.competitionIndex ?? null,
    cpcMicros: low !== undefined && high !== undefined ? Math.round((low + high) / 2) : (high ?? low ?? null),
  };
}

/**
 * Keyword ideas with volume, competition and bid range for a seed keyword
 * (replaces DataForSEO Labs keyword_suggestions when available).
 */
export async function generatePlannerKeywordIdeas(params: {
  accessToken: string;
  seedKeywords: string[];
  country: string;
  language: string;
  pageSize?: number;
}): Promise<PlannerKeyword[]> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    const seed = params.seedKeywords[0] ?? 'keyword';
    return [
      { keyword: seed.toLowerCase(), avgMonthlySearches: 880, competition: 'MEDIUM', competitionIndex: 41, cpcMicros: 2_350_000 },
      { keyword: `${seed} near me`.toLowerCase(), avgMonthlySearches: 320, competition: 'HIGH', competitionIndex: 72, cpcMicros: 3_100_000 },
      { keyword: `best ${seed}`.toLowerCase(), avgMonthlySearches: 90, competition: 'LOW', competitionIndex: 18, cpcMicros: 1_200_000 },
    ];
  }
  if (!isKeywordPlannerReady()) {
    throw new KeywordPlannerUnavailableError(
      'Keyword Planner needs a Google Ads developer token with Basic access and GOOGLE_ADS_PLANNER_CUSTOMER_ID.'
    );
  }
  const { developerToken, loginCustomerId } = getAdsConfig();
  const customerId = plannerCustomerId()!;
  const geo = GEO_TARGETS[params.country.toUpperCase()];
  const lang = LANGUAGES[params.language.toLowerCase().slice(0, 2)] ?? 1000;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.accessToken}`,
    'developer-token': developerToken,
    'Content-Type': 'application/json',
  };
  if (loginCustomerId) headers['login-customer-id'] = loginCustomerId;

  const res = await fetchWithRetry(
    `https://googleads.googleapis.com/${adsApiVersion()}/customers/${customerId}:generateKeywordIdeas`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        language: `languageConstants/${lang}`,
        ...(geo ? { geoTargetConstants: [`geoTargetConstants/${geo}`] } : {}),
        keywordPlanNetwork: 'GOOGLE_SEARCH',
        includeAdultKeywords: false,
        pageSize: Math.min(params.pageSize ?? 100, 1000),
        keywordSeed: { keywords: params.seedKeywords.slice(0, 20) },
      }),
    },
    { timeoutMs: 25_000, maxRetries: 1 }
  );
  return KeywordIdeasResponseSchema.parse(await res.json()).results.map(mapPlannerRow);
}
