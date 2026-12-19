import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import { refreshGoogleOAuthAccessToken } from './credentials.js';
import gscFixture from './__fixtures__/gsc-response.json' with { type: 'json' };

export const GscQueryRequestSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dimensions: z.tuple([z.literal('date'), z.literal('query'), z.literal('page')]),
  rowLimit: z.number().int().min(1).max(25000).default(25000),
  startRow: z.number().int().min(0).default(0),
  dataState: z.enum(['final', 'all']).default('all'),
});

export const GscQueryResponseSchema = z.object({
  rows: z
    .array(
      z.object({
        keys: z.tuple([z.string(), z.string(), z.string()]),
        clicks: z.number(),
        impressions: z.number(),
        ctr: z.number(),
        position: z.number(),
      })
    )
    .default([]),
});

export type GscQueryRow = z.infer<typeof GscQueryResponseSchema>['rows'][number];

export const GoogleTokenRefreshResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive().optional(),
  token_type: z.string().optional(),
});

export async function refreshGoogleAccessToken(
  refreshToken: string
): Promise<string> {
  return refreshGoogleOAuthAccessToken(refreshToken);
}

export interface GscDailyMetricInput {
  metricDate: string;
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
  avgPosition: number;
}

/**
 * Fetches paginated Google Search Console Search Analytics rows for [startDate, endDate].
 * Accepts either a pre-resolved `accessToken` (OAuth or Service Account) or a `refreshToken`.
 */
export async function fetchGscSearchAnalytics(params: {
  gscPropertyUri: string;
  accessToken?: string;
  refreshToken?: string;
  startDate: string;
  endDate: string;
}): Promise<GscDailyMetricInput[]> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    const parsed = GscQueryResponseSchema.parse(gscFixture);
    return parsed.rows.map((r) => ({
      metricDate: r.keys[0],
      query: r.keys[1],
      page: r.keys[2],
      clicks: Math.round(r.clicks),
      impressions: Math.round(r.impressions),
      ctr: r.ctr,
      avgPosition: r.position,
    }));
  }

  const accessToken =
    params.accessToken ??
    (params.refreshToken
      ? await refreshGoogleOAuthAccessToken(params.refreshToken)
      : (() => {
          throw new Error('Either accessToken or refreshToken is required for GSC');
        })());
  const endpoint = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
    params.gscPropertyUri
  )}/searchAnalytics/query`;

  const allRows: GscDailyMetricInput[] = [];
  let startRow = 0;
  const rowLimit = 25000;

  while (true) {
    const reqBody = GscQueryRequestSchema.parse({
      startDate: params.startDate,
      endDate: params.endDate,
      dimensions: ['date', 'query', 'page'],
      rowLimit,
      startRow,
      dataState: 'all',
    });

    const res = await fetchWithRetry(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(reqBody),
    });

    const parsed = GscQueryResponseSchema.parse(await res.json());
    for (const r of parsed.rows) {
      allRows.push({
        metricDate: r.keys[0],
        query: r.keys[1],
        page: r.keys[2],
        clicks: Math.round(r.clicks),
        impressions: Math.round(r.impressions),
        ctr: r.ctr,
        avgPosition: r.position,
      });
    }

    if (parsed.rows.length < rowLimit) {
      break;
    }
    startRow += rowLimit;
  }

  return allRows;
}

export const GscDimensionBreakdownRowSchema = z.object({
  key: z.string(),
  clicks: z.number().nonnegative(),
  impressions: z.number().nonnegative(),
  ctr: z.number().nonnegative(),
  position: z.number().nonnegative(),
});

export type GscDimensionBreakdownRow = z.infer<typeof GscDimensionBreakdownRowSchema>;

const GscBreakdownResponseSchema = z.object({
  rows: z
    .array(
      z.object({
        keys: z.array(z.string()).min(1),
        clicks: z.number(),
        impressions: z.number(),
        ctr: z.number(),
        position: z.number(),
      })
    )
    .default([]),
});

/**
 * Fetches live GSC country & device breakdowns using the existing webmasters.readonly token ($0).
 */
export async function fetchGscBreakdowns(params: {
  gscPropertyUri: string;
  accessToken: string;
  startDate: string;
  endDate: string;
}): Promise<{
  countries: GscDimensionBreakdownRow[];
  devices: GscDimensionBreakdownRow[];
}> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return {
      countries: [
        { key: 'aus', clicks: 420, impressions: 12400, ctr: 0.034, position: 14.2 },
        { key: 'nzl', clicks: 55, impressions: 1900, ctr: 0.029, position: 18.6 },
        { key: 'usa', clicks: 38, impressions: 1400, ctr: 0.027, position: 24.1 },
      ],
      devices: [
        { key: 'MOBILE', clicks: 310, impressions: 9200, ctr: 0.034, position: 13.8 },
        { key: 'DESKTOP', clicks: 190, impressions: 6100, ctr: 0.031, position: 15.1 },
        { key: 'TABLET', clicks: 13, impressions: 400, ctr: 0.032, position: 16.4 },
      ],
    };
  }

  const endpoint = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
    params.gscPropertyUri
  )}/searchAnalytics/query`;

  async function queryDim(dimension: 'country' | 'device', rowLimit: number) {
    const res = await fetchWithRetry(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        startDate: params.startDate,
        endDate: params.endDate,
        dimensions: [dimension],
        rowLimit,
        dataState: 'all',
      }),
    });
    const parsed = GscBreakdownResponseSchema.parse(await res.json());
    return parsed.rows.map((r) =>
      GscDimensionBreakdownRowSchema.parse({
        key: r.keys[0] ?? 'unknown',
        clicks: Math.round(r.clicks),
        impressions: Math.round(r.impressions),
        ctr: Number(r.ctr.toFixed(4)),
        position: Number(r.position.toFixed(2)),
      })
    );
  }

  const [countries, devices] = await Promise.all([
    queryDim('country', 25),
    queryDim('device', 5),
  ]);
  return { countries, devices };
}
