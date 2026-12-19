import { z } from 'zod';
import { fetchWithRetry } from '../http.js';
import { refreshGoogleOAuthAccessToken } from './credentials.js';
import ga4Fixture from './__fixtures__/ga4-response.json' with { type: 'json' };

export const Ga4DailyNormalizedSchema = z.object({
  metricDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  organicSessions: z.number().int().nonnegative(),
  engagedSessions: z.number().int().nonnegative(),
  conversions: z.number().int().nonnegative(),
  avgEngagementSeconds: z.number().nonnegative(),
});

export type Ga4DailyNormalized = z.infer<typeof Ga4DailyNormalizedSchema>;

export const Ga4RunReportResponseSchema = z.object({
  rows: z
    .array(
      z.object({
        dimensionValues: z.array(z.object({ value: z.string() })).min(1),
        metricValues: z.array(z.object({ value: z.string() })).min(4),
      })
    )
    .default([]),
});

function formatGa4Date(yyyymmdd: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(yyyymmdd)) return yyyymmdd;
  if (/^\d{8}$/.test(yyyymmdd)) {
    return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
  }
  throw new Error(`Invalid GA4 date value: ${yyyymmdd}`);
}

export function normalizeGa4Response(raw: unknown): Ga4DailyNormalized[] {
  const parsed = Ga4RunReportResponseSchema.parse(raw);
  return parsed.rows.map((row) =>
    Ga4DailyNormalizedSchema.parse({
      metricDate: formatGa4Date(row.dimensionValues[0]?.value ?? ''),
      organicSessions: Math.round(Number(row.metricValues[0]?.value ?? 0)),
      engagedSessions: Math.round(Number(row.metricValues[1]?.value ?? 0)),
      conversions: Math.round(Number(row.metricValues[2]?.value ?? 0)),
      avgEngagementSeconds: Number(row.metricValues[3]?.value ?? 0),
    })
  );
}

/**
 * Fetches daily Organic Search metrics from Google Analytics 4 Data API.
 */
export async function fetchGa4OrganicMetrics(params: {
  ga4PropertyId: string;
  accessToken?: string;
  refreshToken?: string;
  startDate: string;
  endDate: string;
}): Promise<Ga4DailyNormalized[]> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return normalizeGa4Response(ga4Fixture);
  }

  const accessToken =
    params.accessToken ??
    (params.refreshToken
      ? await refreshGoogleOAuthAccessToken(params.refreshToken)
      : (() => {
          throw new Error('Either accessToken or refreshToken is required for GA4');
        })());
  const propertyPath = params.ga4PropertyId.startsWith('properties/')
    ? params.ga4PropertyId
    : `properties/${params.ga4PropertyId}`;
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/${propertyPath}:runReport`;

  const res = await fetchWithRetry(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      dateRanges: [{ startDate: params.startDate, endDate: params.endDate }],
      dimensions: [{ name: 'date' }],
      metrics: [
        { name: 'sessions' },
        { name: 'engagedSessions' },
        { name: 'conversions' },
        { name: 'averageSessionDuration' },
      ],
      dimensionFilter: {
        filter: {
          fieldName: 'sessionDefaultChannelGroup',
          stringFilter: {
            matchType: 'EXACT',
            value: 'Organic Search',
          },
        },
      },
    }),
  });

  return normalizeGa4Response(await res.json());
}

export const Ga4BreakdownRowSchema = z.object({
  key: z.string(),
  sessions: z.number().int().nonnegative(),
  conversions: z.number().int().nonnegative(),
});

export type Ga4BreakdownRow = z.infer<typeof Ga4BreakdownRowSchema>;

const Ga4BreakdownResponseSchema = z.object({
  rows: z
    .array(
      z.object({
        dimensionValues: z.array(z.object({ value: z.string() })).min(1),
        metricValues: z.array(z.object({ value: z.string() })).min(2),
      })
    )
    .default([]),
});

/**
 * Fetches GA4 traffic channels (Organic Search, Paid Search, Direct, Social, Referral),
 * country, and device breakdowns using the existing analytics.readonly token ($0).
 */
export async function fetchGa4Breakdowns(params: {
  ga4PropertyId: string;
  accessToken: string;
  startDate: string;
  endDate: string;
}): Promise<{
  channels: Ga4BreakdownRow[];
  countries: Ga4BreakdownRow[];
  devices: Ga4BreakdownRow[];
}> {
  if (process.env.MOCK_FREE_PROVIDERS === 'true') {
    return {
      channels: [
        { key: 'Organic Search', sessions: 410, conversions: 18 },
        { key: 'Direct', sessions: 165, conversions: 7 },
        { key: 'Paid Search', sessions: 92, conversions: 5 },
        { key: 'Referral', sessions: 44, conversions: 2 },
      ],
      countries: [
        { key: 'Australia', sessions: 590, conversions: 28 },
        { key: 'New Zealand', sessions: 64, conversions: 3 },
        { key: 'United States', sessions: 57, conversions: 1 },
      ],
      devices: [
        { key: 'mobile', sessions: 420, conversions: 15 },
        { key: 'desktop', sessions: 270, conversions: 16 },
        { key: 'tablet', sessions: 21, conversions: 1 },
      ],
    };
  }

  const propertyPath = params.ga4PropertyId.startsWith('properties/')
    ? params.ga4PropertyId
    : `properties/${params.ga4PropertyId}`;
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/${propertyPath}:runReport`;

  async function queryDim(
    dim: 'sessionDefaultChannelGroup' | 'country' | 'deviceCategory',
    limit: number
  ) {
    const res = await fetchWithRetry(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: params.startDate, endDate: params.endDate }],
        dimensions: [{ name: dim }],
        metrics: [{ name: 'sessions' }, { name: 'conversions' }],
        limit,
      }),
    });
    const parsed = Ga4BreakdownResponseSchema.parse(await res.json());
    return parsed.rows.map((r) =>
      Ga4BreakdownRowSchema.parse({
        key: r.dimensionValues[0]?.value || '(not set)',
        sessions: Math.round(Number(r.metricValues[0]?.value ?? 0)),
        conversions: Math.round(Number(r.metricValues[1]?.value ?? 0)),
      })
    );
  }

  const [channels, countries, devices] = await Promise.all([
    queryDim('sessionDefaultChannelGroup', 10),
    queryDim('country', 25),
    queryDim('deviceCategory', 5),
  ]);
  return { channels, countries, devices };
}
