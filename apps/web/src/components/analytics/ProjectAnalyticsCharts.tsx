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

const CHART_COLORS = ['#4361EE', '#A5B4FC', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899'];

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
  const [loadingExtra, setLoadingExtra] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoadingExtra(true);
    const endpoint =
      mode === 'agency'
        ? `/api/agency/projects/${projectId}/analytics-visuals`
        : `/api/portal/projects/${projectId}/analytics-visuals`;
    fetch(endpoint)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AnalyticsPayload | null) => {
        if (!cancelled && d) setExtra(d);
      })
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setLoadingExtra(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, mode]);

  const trendData = dailyTrend.map((d) => ({
    ...d,
    shortDate: d.date.slice(5),
  }));

  const sparse = trendData.length < 7;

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
              Organic search performance
            </h2>
            <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-[#6B7280]">
              <LegendDot color={accent} label="Clicks (left axis)" />
              <LegendDot color="#A5B4FC" label="Impressions (right axis)" />
              {showPosition && <LegendDot color="#10B981" label="Avg position" dashed />}
              {sparse && (
                <span className="text-[#B45309]">
                  Only {trendData.length} day{trendData.length === 1 ? '' : 's'} synced so far
                </span>
              )}
            </div>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-[#374151] cursor-pointer">
            <input
              type="checkbox"
              checked={showPosition}
              onChange={(e) => setShowPosition(e.target.checked)}
            />
            Show position
          </label>
        </div>

        {trendData.length === 0 ? (
          <div className="h-56 flex items-center justify-center text-xs text-[#6B7280] bg-[#FAFAFB] rounded-xl border border-dashed border-[#E6E8EC]">
            No Search Console daily data synced yet.
          </div>
        ) : (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={trendData} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
                <defs>
                  <linearGradient id="clicksFillGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={accent} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={accent} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--chart-grid, #F3F4F6)" vertical={false} />
                <XAxis
                  dataKey="shortDate"
                  tick={{ fontSize: 11, fill: '#6B7280' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis
                  yAxisId="clicks"
                  tick={{ fontSize: 11, fill: '#6B7280' }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                  width={40}
                />
                <YAxis
                  yAxisId="impressions"
                  orientation="right"
                  tick={{ fontSize: 11, fill: '#6B7280' }}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                  width={44}
                />
                {/* Position gets its own hidden, inverted axis: rank 1 sits at the top. */}
                <YAxis yAxisId="position" hide reversed domain={[1, 'dataMax + 2']} />
                <Tooltip content={<TrendTooltip accent={accent} />} />
                {[...annotationDates].map((sd) => (
                  <ReferenceLine
                    key={sd}
                    yAxisId="clicks"
                    x={sd}
                    stroke="#9CA3AF"
                    strokeDasharray="3 3"
                  />
                ))}
                <Area
                  yAxisId="clicks"
                  type="monotone"
                  dataKey="clicks"
                  name="Clicks"
                  stroke={accent}
                  strokeWidth={2.25}
                  fill="url(#clicksFillGrad)"
                  dot={sparse ? { r: 3.5, fill: accent, strokeWidth: 0 } : false}
                  activeDot={{ r: 4 }}
                />
                <Line
                  yAxisId="impressions"
                  type="monotone"
                  dataKey="impressions"
                  name="Impressions"
                  stroke="#A5B4FC"
                  strokeWidth={2}
                  dot={sparse ? { r: 3, fill: '#A5B4FC', strokeWidth: 0 } : false}
                />
                {showPosition && (
                  <Line
                    yAxisId="position"
                    type="monotone"
                    dataKey="avgPosition"
                    name="Avg position"
                    stroke="#10B981"
                    strokeWidth={1.75}
                    strokeDasharray="4 3"
                    dot={sparse ? { r: 3, fill: '#10B981', strokeWidth: 0 } : false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* 2. World Traffic Map + Channel & Device Donuts */}
      <div className="grid grid-cols-1 [&>*]:min-w-0 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2">
          <WorldTrafficMap
            data={countriesFallback}
            accentColor={accent}
            subtitle={
              extra?.liveSourceNote ??
              'Search Console clicks by country, last 28 days.'
            }
          />
        </div>

        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-[#111827]">
              Channels & devices
            </h3>
            <p className="text-xs text-[#6B7280] mt-0.5">
              GA4 sessions, last 28 days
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
          ) : loadingExtra ? (
            <div className="h-36 flex items-center justify-center text-xs text-[#6B7280] bg-[#FAFAFB] rounded-xl border border-dashed border-[#E6E8EC]">
              Loading analytics...
            </div>
          ) : (
            <div className="h-36 flex items-center justify-center text-xs text-[#6B7280] bg-[#FAFAFB] rounded-xl border border-dashed border-[#E6E8EC]">
              Connect GA4 to see channel and device split.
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

      {/* 3. Top queries, top pages and authority benchmark */}
      <div className="grid grid-cols-1 [&>*]:min-w-0 lg:grid-cols-3 gap-4">
        <RankedList
          title="Top queries"
          caption="Last 28 days · by impressions"
          emptyText="Query data appears after the first Search Console sync."
          color="#A5B4FC"
          rows={(extra?.topQueries ?? []).slice(0, 6).map((q) => ({
            key: q.query,
            label: q.query,
            value: q.impressions,
            meta: `${q.clicks.toLocaleString()} clicks · pos ${q.avgPosition.toFixed(1)}`,
          }))}
        />
        <RankedList
          title="Top landing pages"
          caption="Last 28 days · by impressions"
          emptyText="Page data appears after the first Search Console sync."
          color={accent}
          rows={(extra?.topPages ?? []).slice(0, 6).map((p) => ({
            key: p.page,
            label: shortPath(p.page),
            title: p.page,
            value: p.impressions,
            meta: `${p.clicks.toLocaleString()} clicks · pos ${p.avgPosition.toFixed(1)}`,
          }))}
        />
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-[#111827]">Authority vs. competitors</h3>
          <p className="text-[11px] text-[#6B7280] mt-0.5 mb-4">OpenPageRank, 0–10 scale</p>
          {authChartData.length === 0 ? (
            <p className="text-xs text-[#6B7280] py-8 text-center">
              Scores appear after the monthly OpenPageRank sync.
            </p>
          ) : (
            <ul className="space-y-3">
              {[...authChartData]
                .sort((x, y) => y.score - x.score)
                .map((d) => (
                  <li key={d.fullDomain}>
                    <div className="flex items-center justify-between gap-2 text-xs mb-1">
                      <span
                        className={`truncate ${d.isClient ? 'font-semibold text-[#111827]' : 'text-[#374151]'}`}
                        title={d.fullDomain}
                      >
                        {d.fullDomain.replace(/^www\./, '')}
                        {d.isClient && (
                          <span className="ml-1.5 text-[10px] font-medium text-[#6B7280]">You</span>
                        )}
                      </span>
                      <span className="tabular-nums font-medium text-[#111827]">{d.score.toFixed(2)}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#F3F4F6] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${(d.score / 10) * 100}%`,
                          backgroundColor: d.isClient ? accent : '#94A3B8',
                        }}
                      />
                    </div>
                  </li>
                ))}
              {authChartData.length === 1 && (
                <li className="text-[11px] text-[#6B7280] pt-1">
                  Add competitors on the Keywords tab to compare authority.
                </li>
              )}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function shortPath(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname === '/' ? u.hostname.replace(/^www\./, '') + '/' : u.pathname;
  } catch {
    return url;
  }
}

function LegendDot({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="inline-block w-3 h-0.5 rounded-full"
        style={
          dashed
            ? { backgroundImage: `linear-gradient(90deg, ${color} 60%, transparent 0)`, backgroundSize: '4px 2px' }
            : { backgroundColor: color }
        }
      />
      {label}
    </span>
  );
}

interface TrendTooltipProps {
  accent: string;
  active?: boolean;
  label?: string;
  payload?: Array<{ dataKey?: string | number; value?: number }>;
}

function TrendTooltip({ accent, active, label, payload }: TrendTooltipProps) {
  if (!active || !payload?.length) return null;
  const get = (k: string) => payload.find((p) => p.dataKey === k)?.value;
  const clicks = get('clicks');
  const impressions = get('impressions');
  const position = get('avgPosition');
  const ctr = clicks !== undefined && impressions ? (clicks / impressions) * 100 : null;
  return (
    <div className="rounded-xl border border-[#E6E8EC] bg-white px-3 py-2 text-xs shadow-lg tabular-nums min-w-[150px]">
      <div className="font-semibold text-[#111827] mb-1">{label}</div>
      {clicks !== undefined && (
        <Row color={accent} name="Clicks" value={clicks.toLocaleString()} />
      )}
      {impressions !== undefined && (
        <Row color="#A5B4FC" name="Impressions" value={impressions.toLocaleString()} />
      )}
      {ctr !== null && <Row color="#9CA3AF" name="CTR" value={`${ctr.toFixed(2)}%`} />}
      {position !== undefined && (
        <Row color="#10B981" name="Avg position" value={position.toFixed(1)} />
      )}
    </div>
  );
}

function Row({ color, name, value }: { color: string; name: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-0.5">
      <span className="inline-flex items-center gap-1.5 text-[#6B7280]">
        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
        {name}
      </span>
      <span className="font-medium text-[#111827]">{value}</span>
    </div>
  );
}

function RankedList({
  title,
  caption,
  emptyText,
  color,
  rows,
}: {
  title: string;
  caption: string;
  emptyText: string;
  color: string;
  rows: Array<{ key: string; label: string; title?: string; value: number; meta: string }>;
}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
      <h3 className="text-sm font-semibold text-[#111827]">{title}</h3>
      <p className="text-[11px] text-[#6B7280] mt-0.5 mb-4">{caption}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-[#6B7280] py-8 text-center">{emptyText}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex items-baseline justify-between gap-3 text-xs mb-1">
                <span className="truncate text-[#111827]" title={r.title ?? r.label}>
                  {r.label}
                </span>
                <span className="tabular-nums font-medium text-[#111827] shrink-0">
                  {r.value.toLocaleString()}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[#F3F4F6] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${(r.value / max) * 100}%`, backgroundColor: color }}
                />
              </div>
              <div className="text-[10px] text-[#9CA3AF] mt-1 tabular-nums">{r.meta}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
