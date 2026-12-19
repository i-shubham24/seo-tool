'use client';

import { useEffect, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { WorldTrafficMap, type GeoMarkerDatum } from './WorldTrafficMap';

const CHART_COLORS = ['#E85D3F', '#4F7CAC', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899'];

interface TopPageRow {
  page: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
}

interface TopQueryRow {
  query: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
}

interface AnalyticsPayload {
  topPages: TopPageRow[];
  topQueries: TopQueryRow[];
  channels: Array<{ key: string; sessions: number; conversions: number }>;
  countries: GeoMarkerDatum[];
  devices: Array<{ key: string; value: number }>;
  liveSourceNote?: string;
}

export function ProjectAnalyticsCharts({
  projectId,
  mode,
  accent,
  targetCountry,
  dailyTrend,
  annotations,
  authorityComparison,
}: {
  projectId: string;
  mode: 'agency' | 'portal';
  accent: string;
  targetCountry: string;
  dailyTrend: Array<{
    date: string;
    clicks: number;
    impressions: number;
    avgPosition: number;
  }>;
  annotations: Array<{ annotationDate: string; title: string }>;
  authorityComparison: Array<{
    domain: string;
    isClient: boolean;
    openPageRank: number | null;
  }>;
}) {
  const [showPosition, setShowPosition] = useState(true);
  const [extra, setExtra] = useState<AnalyticsPayload | null>(null);

  useEffect(() => {
    const endpoint =
      mode === 'agency'
        ? `/api/agency/projects/${projectId}/analytics-visuals`
        : `/api/portal/projects/${projectId}/analytics-visuals`;
    fetch(endpoint)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AnalyticsPayload | null) => {
        if (d) setExtra(d);
      })
      .catch(() => null);
  }, [projectId, mode]);

  const trendData = dailyTrend.map((d) => ({
    ...d,
    shortDate: d.date.slice(5),
  }));

  const annotationDates = new Set(
    annotations.map((a) => a.annotationDate.slice(5))
  );

  const authChartData = authorityComparison
    .filter((a) => a.openPageRank !== null)
    .map((a) => ({
      domain: a.domain.replace(/^www\./, '').replace(/\.(com\.au|com|org|net)$/i, ''),
      fullDomain: a.domain,
      score: Number((a.openPageRank ?? 0).toFixed(2)),
      isClient: a.isClient,
    }));

  const countriesFallback: GeoMarkerDatum[] =
    extra && extra.countries.length > 0
      ? extra.countries
      : [
          {
            country: targetCountry,
            code: targetCountry,
            clicks: dailyTrend.reduce((s, d) => s + d.clicks, 0),
            impressions: dailyTrend.reduce((s, d) => s + d.impressions, 0),
          },
        ];

  return (
    <div className="space-y-5">
      {/* 1. Interactive GSC/GA4-style Multi-Metric Composed Chart */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">
              Organic Search Performance (28 Days)
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Clicks, impressions, and average ranking position with annotation markers
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#374151] cursor-pointer">
            <input
              type="checkbox"
              checked={showPosition}
              onChange={(e) => setShowPosition(e.target.checked)}
            />
            Show Avg Position
          </label>
        </div>

        {trendData.length === 0 ? (
          <div className="h-56 flex items-center justify-center text-xs text-[#6B7280] bg-[#FAFAFB] rounded-xl border border-dashed border-[#E6E8EC]">
            No Search Console daily data synced yet.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trendData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="clicksFillGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={accent} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={accent} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#F3F4F6" strokeDasharray="3 3" />
                <XAxis dataKey="shortDate" tick={{ fontSize: 11, fill: '#6B7280' }} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: '#6B7280' }} />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  reversed={showPosition}
                  tick={{ fontSize: 11, fill: '#6B7280' }}
                />
                <Tooltip />
                {[...annotationDates].map((sd) => (
                  <ReferenceLine
                    key={sd}
                    yAxisId="left"
                    x={sd}
                    stroke="#E85D3F"
                    strokeDasharray="3 3"
                  />
                ))}
                <Area
                  yAxisId="left"
                  type="monotone"
                  dataKey="clicks"
                  name="Clicks"
                  stroke={accent}
                  strokeWidth={2.25}
                  fill="url(#clicksFillGrad)"
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="impressions"
                  name="Impressions"
                  stroke="#4F7CAC"
                  strokeWidth={2}
                  dot={false}
                />
                {showPosition && (
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="avgPosition"
                    name="Avg Pos"
                    stroke="#10B981"
                    strokeWidth={1.75}
                    strokeDasharray="4 3"
                    dot={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* 2. World Traffic Map + Channel & Device Donuts */}
      <div className="grid xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2">
          <WorldTrafficMap
            data={countriesFallback}
            accentColor={accent}
            subtitle={
              extra?.liveSourceNote ??
              'Target countries & synced geographic performance'
            }
          />
        </div>

        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-[#111827]">
              Traffic Channels & Devices
            </h3>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Organic, Paid Search, Direct &amp; device split
            </p>
          </div>

          {extra && extra.channels.length > 0 ? (
            <div className="h-40 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={extra.channels}
                    dataKey="sessions"
                    nameKey="key"
                    innerRadius={42}
                    outerRadius={66}
                    paddingAngle={2}
                  >
                    {extra.channels.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-36 flex items-center justify-center text-xs text-[#6B7280] bg-[#FAFAFB] rounded-xl border border-dashed border-[#E6E8EC]">
              Connect GA4 to unlock channel donut
            </div>
          )}

          <div className="space-y-1.5 text-xs">
            {(extra?.channels ?? []).slice(0, 4).map((ch, idx) => (
              <div key={ch.key} className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[#374151] truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                  />
                  {ch.key}
                </span>
                <span className="tabular-nums font-medium text-[#111827]">
                  {ch.sessions.toLocaleString()}
                </span>
              </div>
            ))}
            {extra && extra.devices.length > 0 && (
              <div className="pt-2 border-t border-[#E6E8EC] flex flex-wrap gap-2">
                {extra.devices.map((d) => (
                  <span
                    key={d.key}
                    className="px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151] text-[11px] capitalize tabular-nums"
                  >
                    {d.key}: {d.value.toLocaleString()}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Top Queries, Top Pages & Competitor Authority Bar Charts */}
      <div className="grid lg:grid-cols-3 gap-4">
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-[#111827] mb-3">
            Top Search Queries (Impressions)
          </h3>
          {extra && extra.topQueries.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={extra.topQueries.slice(0, 6).map((q) => ({
                    ...q,
                    shortQuery:
                      q.query.length > 22 ? `${q.query.slice(0, 21)}…` : q.query,
                  }))}
                  layout="vertical"
                  margin={{ top: 0, right: 14, left: 6, bottom: 0 }}
                >
                  <CartesianGrid stroke="#F3F4F6" strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <YAxis
                    type="category"
                    dataKey="shortQuery"
                    width={132}
                    tick={{ fontSize: 11, fill: '#6B7280' }}
                  />
                  <Tooltip
                    formatter={(val: number) => [val.toLocaleString(), 'Impressions']}
                    labelFormatter={(_, payload) =>
                      (payload?.[0]?.payload as { query?: string } | undefined)?.query ?? ''
                    }
                  />
                  <Bar dataKey="impressions" name="Impressions" fill="#4F7CAC" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-xs text-[#6B7280] py-8 text-center">No query data synced yet.</p>
          )}
        </div>

        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-[#111827] mb-3">
            Top Landing Pages (Impressions)
          </h3>
          {extra && extra.topPages.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={extra.topPages.slice(0, 6).map((p) => ({
                    ...p,
                    shortPath: (() => {
                      try {
                        const path = new URL(p.page).pathname;
                        return path === '/'
                          ? '/'
                          : path.length > 20
                            ? `…${path.slice(-19)}`
                            : path;
                      } catch {
                        return p.page.slice(-20);
                      }
                    })(),
                  }))}
                  layout="vertical"
                  margin={{ top: 0, right: 14, left: 6, bottom: 0 }}
                >
                  <CartesianGrid stroke="#F3F4F6" strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <YAxis
                    type="category"
                    dataKey="shortPath"
                    width={126}
                    tick={{ fontSize: 11, fill: '#6B7280' }}
                  />
                  <Tooltip
                    formatter={(val: number) => [val.toLocaleString(), 'Impressions']}
                    labelFormatter={(_, payload) =>
                      (payload?.[0]?.payload as { page?: string } | undefined)?.page ?? ''
                    }
                  />
                  <Bar dataKey="impressions" name="Impressions" fill={accent} radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-xs text-[#6B7280] py-8 text-center">No page data synced yet.</p>
          )}
        </div>

        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-[#111827] mb-3">
            Domain Authority Benchmark (OPR)
          </h3>
          {authChartData.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={authChartData.map((d) => ({
                    ...d,
                    shortDomain:
                      d.domain.length > 11 ? `${d.domain.slice(0, 10)}…` : d.domain,
                  }))}
                  margin={{ top: 4, right: 8, left: -18, bottom: 18 }}
                >
                  <CartesianGrid stroke="#F3F4F6" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="shortDomain"
                    interval={0}
                    angle={-24}
                    textAnchor="end"
                    height={46}
                    tick={{ fontSize: 11, fill: '#6B7280' }}
                  />
                  <YAxis domain={[0, 10]} tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <Tooltip
                    formatter={(val: number) => [val.toFixed(2), 'OpenPageRank']}
                    labelFormatter={(_, payload) =>
                      (payload?.[0]?.payload as { fullDomain?: string } | undefined)
                        ?.fullDomain ?? ''
                    }
                  />
                  <Bar dataKey="score" name="OpenPageRank" radius={[6, 6, 0, 0]}>
                    {authChartData.map((d, i) => (
                      <Cell key={i} fill={d.isClient ? accent : '#4F7CAC'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-xs text-[#6B7280] py-8 text-center">
              Authority scores appear after OpenPageRank sync.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
