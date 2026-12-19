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
  apiVersion = 'v18'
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
  const version = params.apiVersion ?? 'v18';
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
