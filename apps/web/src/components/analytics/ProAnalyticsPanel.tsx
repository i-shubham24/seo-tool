'use client';

import { useEffect, useState } from 'react';
import {
  Activity,
  DollarSign,
  Layers,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { ProAnalyticsData } from '@/lib/pro-analytics';

export function ProAnalyticsPanel({
  projectId,
  mode,
}: {
  projectId: string;
  mode: 'agency' | 'portal';
}) {
  const [data, setData] = useState<ProAnalyticsData | null>(null);
  const [convInput, setConvInput] = useState('150');
  const [currencyInput, setCurrencyInput] = useState('AUD');
  const [savingRev, setSavingRev] = useState(false);

  const [serpQuery, setSerpQuery] = useState('');
  const [checkingSerp, setCheckingSerp] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadPro() {
    const url =
      mode === 'agency'
        ? `/api/agency/projects/${projectId}/pro-analytics`
        : `/api/portal/projects/${projectId}/pro-analytics`;
    const res = await fetch(url);
    if (!res.ok) return;
    const json = (await res.json()) as ProAnalyticsData;
    setData(json);
    if (json.revenue.avgConversionValueCents > 0) {
      setConvInput(String((json.revenue.avgConversionValueCents / 100).toFixed(0)));
    }
    setCurrencyInput(json.revenue.currency || 'USD');
  }

  useEffect(() => {
    void loadPro();
  }, [projectId, mode]);

  async function handleSaveConv(e: React.FormEvent) {
    e.preventDefault();
    setSavingRev(true);
    setMsg(null);
    setErr(null);
    try {
      const cents = Math.max(0, Math.round((Number(convInput) || 0) * 100));
      const res = await fetch(`/api/agency/projects/${projectId}/pro-analytics`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_conversion_value',
          avgConversionValueCents: cents,
          currency: currencyInput.trim() || 'USD',
        }),
      });
      if (!res.ok) {
        setErr('Failed to update conversion value.');
        return;
      }
      setMsg('Conversion value updated.');
      await loadPro();
    } finally {
      setSavingRev(false);
    }
  }

  async function handleCheckSerp(e: React.FormEvent) {
    e.preventDefault();
    if (!serpQuery.trim()) return;
    setCheckingSerp(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/pro-analytics`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: serpQuery.trim() }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErr(json.error ?? 'Failed to check SERP features.');
        return;
      }
      setSerpQuery('');
      setMsg('SERP features captured & saved.');
      await loadPro();
    } finally {
      setCheckingSerp(false);
    }
  }

  if (!data) return null;

  const anom = data.anomalies;

  return (
    <div className="mb-5 space-y-4">
      {msg && (
        <div className="px-3.5 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          {msg}
        </div>
      )}
      {err && (
        <div className="px-3.5 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
          {err}
        </div>
      )}

      <div className="grid grid-cols-1 [&>*]:min-w-0 lg:grid-cols-3 gap-4">
        {/* 1. Revenue Pipeline Attribution */}
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
              <DollarSign className="w-4 h-4 text-[#059669]" />
              <span>Estimated SEO Pipeline (28d)</span>
            </h3>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151]">
              {data.revenue.currency}
            </span>
          </div>
          <div className="text-2xl font-semibold text-[#111827] tabular-nums">
            {data.revenue.avgConversionValueCents > 0
              ? `${data.revenue.currency} ${data.revenue.estimatedPipelineValue.toLocaleString()}`
              : mode === 'agency'
                ? 'Set a value per lead'
                : 'Not configured'}
          </div>
          <p className="text-xs text-[#6B7280]">
            {data.revenue.conversions28d > 0
              ? `${data.revenue.conversions28d} GA4 organic conversions tracked`
              : `${data.revenue.clicks28d.toLocaleString()} organic clicks, assuming 2.5% become leads (no GA4 conversions tracked yet).`}
          </p>

          {mode === 'agency' && (
            <form onSubmit={(e) => void handleSaveConv(e)} className="flex gap-1.5 pt-1">
              <input
                type="number"
                min={0}
                value={convInput}
                onChange={(e) => setConvInput(e.target.value)}
                placeholder="Value / lead"
                className="w-24 px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-lg bg-[#F9FAFB]"
              />
              <input
                type="text"
                maxLength={5}
                value={currencyInput}
                onChange={(e) => setCurrencyInput(e.target.value.toUpperCase())}
                className="w-16 px-2 py-1.5 text-xs border border-[#E6E8EC] rounded-lg bg-[#F9FAFB]"
              />
              <button
                type="submit"
                disabled={savingRev}
                className="px-3 py-1.5 rounded-lg bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                {savingRev ? '...' : 'Save'}
              </button>
            </form>
          )}
        </div>

        {/* 2. Statistical Anomaly Radar */}
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-[#4361EE]" />
              <span>GSC Anomaly Radar (7d vs 28d)</span>
            </h3>
            <span
              className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full ${
                anom.status === 'spike'
                  ? 'bg-[#ECFDF5] text-[#059669]'
                  : anom.status === 'drop'
                    ? 'bg-[#FEF2F2] text-[#B91C1C]'
                    : 'bg-[#F3F4F6] text-[#374151]'
              }`}
            >
              {anom.status === 'spike' && <TrendingUp className="w-3 h-3" />}
              {anom.status === 'drop' && <TrendingDown className="w-3 h-3" />}
              {anom.status.replace('_', ' ')}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
            <div className="p-2.5 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC]">
              <div className="text-[11px] text-[#6B7280]">Clicks / day</div>
              <div className="font-semibold text-[#111827] mt-0.5">
                {anom.recentAvgClicks} <span className="text-[#6B7280] font-normal">vs {anom.baselineAvgClicks}</span>
              </div>
              <div className="text-[11px] text-[#6B7280]">z = {anom.clicksZScore}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC]">
              <div className="text-[11px] text-[#6B7280]">Impr / day</div>
              <div className="font-semibold text-[#111827] mt-0.5">
                {anom.recentAvgImpressions} <span className="text-[#6B7280] font-normal">vs {anom.baselineAvgImpressions}</span>
              </div>
              <div className="text-[11px] text-[#6B7280]">z = {anom.impressionsZScore}</div>
            </div>
          </div>
        </div>

        {/* 3. SERP Feature & AI Overview Matrix */}
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[#4361EE]" />
              <span>SERP Features &amp; Snippets</span>
            </h3>
            <span className="text-[11px] text-[#6B7280] tabular-nums">
              {data.serpFeatures.length} tracked
            </span>
          </div>

          {mode === 'agency' && (
            <form onSubmit={(e) => void handleCheckSerp(e)} className="flex gap-1.5">
              <input
                type="text"
                value={serpQuery}
                onChange={(e) => setSerpQuery(e.target.value)}
                placeholder="Check query features..."
                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-[#E6E8EC] rounded-lg bg-[#F9FAFB]"
              />
              <button
                type="submit"
                disabled={checkingSerp}
                className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                <Search className="w-3 h-3" />
                {checkingSerp ? '...' : 'Scan'}
              </button>
            </form>
          )}

          {data.serpFeatures.length === 0 ? (
            <p className="text-xs text-[#6B7280]">
              Scan a keyword to detect Featured Snippets, PAA, Local Pack, AI Overview and sitelinks.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-36 overflow-y-auto text-xs">
              {data.serpFeatures.slice(0, 5).map((f) => (
                <div
                  key={f.id}
                  className="p-2 rounded-lg bg-[#FAFAFB] border border-[#E6E8EC] flex flex-wrap items-center justify-between gap-1.5"
                >
                  <span className="font-medium text-[#111827] truncate">{f.query}</span>
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    {f.hasFeaturedSnippet && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full ${
                          f.clientOwnsSnippet
                            ? 'bg-[#ECFDF5] text-[#059669]'
                            : 'bg-[#FFF4ED] text-[#C2410C]'
                        }`}
                      >
                        {f.clientOwnsSnippet ? 'Snippet (Us)' : 'Snippet'}
                      </span>
                    )}
                    {f.hasPaa && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[#EFF6FF] text-[#1D4ED8]">
                        PAA
                      </span>
                    )}
                    {f.hasLocalPack && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151]">
                        Map Pack
                      </span>
                    )}
                    {f.hasAiOverview && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full ${
                          f.clientCitedInAiOverview
                            ? 'bg-[#ECFDF5] text-[#059669]'
                            : 'bg-[#F5F3FF] text-[#6D28D9]'
                        }`}
                      >
                        {f.clientCitedInAiOverview ? 'AI Overview (Cited)' : 'AI Overview'}
                      </span>
                    )}
                    {f.hasSitelinks && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full ${
                          f.clientHasSitelinks
                            ? 'bg-[#ECFDF5] text-[#059669]'
                            : 'bg-[#F3F4F6] text-[#374151]'
                        }`}
                      >
                        {f.clientHasSitelinks ? 'Sitelinks (Us)' : 'Sitelinks'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Cannibalization Before/After Cohort Strip (if tracked) */}
      {data.cannibalizationCohorts.length > 0 && (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-4">
          <h3 className="text-xs font-semibold text-[#111827] mb-2">
            Cannibalization Consolidation Cohorts
          </h3>
          <div className="grid grid-cols-1 [&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {data.cannibalizationCohorts.map((c) => (
              <div
                key={c.id}
                className="p-2.5 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[#111827] truncate">{c.query}</div>
                  <div className="text-[11px] text-[#6B7280] tabular-nums">
                    URLs: {c.baselineCompetingUrls} → {c.currentCompetingUrls} · Clicks: {c.baselineClicks28d} → {c.currentClicks28d}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] shrink-0 ${
                    c.status === 'resolved'
                      ? 'bg-[#ECFDF5] text-[#059669]'
                      : 'bg-[#FFFBEB] text-[#92400E]'
                  }`}
                >
                  {c.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Before / After Task ROI Attribution */}
      {data.taskRoi && data.taskRoi.items.length > 0 && (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-[#059669]" />
                <span>Before / After SEO Task ROI (14d Attribution)</span>
              </h3>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Compares 14 days before vs. after completed tasks using Search Console traffic for the target URL or keyword.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
              <span className="px-2.5 py-1 rounded-lg bg-[#ECFDF5] text-[#059669] font-medium">
                {data.taskRoi.netClicksGain14d >= 0 ? '+' : ''}
                {data.taskRoi.netClicksGain14d} clicks / 14d
              </span>
              {data.revenue.avgConversionValueCents > 0 ? (
                <span className="px-2.5 py-1 rounded-lg bg-[#EEF1FE] text-[#4361EE] font-medium">
                  {data.taskRoi.estimatedValueLiftMonthly >= 0 ? '+' : '−'}$
                  {Math.abs(data.taskRoi.estimatedValueLiftMonthly).toLocaleString()}/mo est. lift
                </span>
              ) : (
                <span className="px-2.5 py-1 rounded-lg bg-[#F3F4F6] text-[#6B7280]">
                  Set a conversion value to see $ lift
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {data.taskRoi.items.slice(0, 6).map((item) => (
              <div
                key={item.taskId}
                className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-medium text-[#111827] line-clamp-1">{item.title}</div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] shrink-0 font-medium ${
                      item.outcome === 'positive'
                        ? 'bg-[#ECFDF5] text-[#059669]'
                        : item.outcome === 'negative'
                          ? 'bg-[#FEF2F2] text-[#B91C1C]'
                          : 'bg-[#F3F4F6] text-[#374151]'
                    }`}
                  >
                    {item.outcome === 'measuring'
                      ? `measuring (${item.after.daysWithData}d)`
                      : item.outcome}
                  </span>
                </div>
                <div className="text-[11px] text-[#6B7280] truncate">
                  {item.targetKeyword ? `Keyword: ${item.targetKeyword}` : item.targetUrl} · Done{' '}
                  {item.completedAt.slice(0, 10)}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] tabular-nums text-[#374151]">
                  <span>
                    Clicks: {item.before.clicks} → <strong>{item.after.clicks}</strong>
                  </span>
                  <span>
                    Impr: {item.before.impressions} → <strong>{item.after.impressions}</strong>
                  </span>
                  {item.positionDelta !== null && (
                    <span
                      className={
                        item.positionDelta > 0
                          ? 'text-[#059669] font-medium'
                          : item.positionDelta < 0
                            ? 'text-[#B91C1C]'
                            : ''
                      }
                    >
                      Rank: {item.positionDelta > 0 ? `+${item.positionDelta}` : item.positionDelta}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
