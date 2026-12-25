'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Layers, Plus, Search, Sparkles, Zap } from 'lucide-react';
import type { GscRankBucket, HybridRankExplorerData } from '@/lib/hybrid-rank-tracker';

const BUCKETS: Array<{ id: GscRankBucket; label: string }> = [
  { id: 'all', label: 'All Queries' },
  { id: 'top3', label: 'Top 3' },
  { id: 'page1', label: 'Page 1 (#4-10)' },
  { id: 'striking', label: 'Striking (#4-25)' },
  { id: 'page2plus', label: 'Page 2+ (>25)' },
];

export function HybridGscRankExplorer({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [data, setData] = useState<HybridRankExplorerData | null>(null);
  const [bucket, setBucket] = useState<GscRankBucket>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load(nextBucket = bucket, nextSearch = search) {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        bucket: nextBucket,
        limit: '100',
        ...(nextSearch.trim() ? { search: nextSearch.trim() } : {}),
      });
      const res = await fetch(
        `/api/agency/projects/${projectId}/keywords/hybrid-tracker?${qs.toString()}`
      );
      if (res.ok) {
        setData((await res.json()) as HybridRankExplorerData);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load('all', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  async function handleAutoTier() {
    setBusyKey('auto');
    setNotice(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${projectId}/keywords/hybrid-tracker`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'auto_tier_striking_distance', maxCount: 10 }),
        }
      );
      const json = (await res.json()) as { promotedCount?: number; error?: string };
      if (!res.ok) {
        setNotice(json.error ?? 'Could not promote keywords.');
        return;
      }
      setNotice(
        `Promoted ${json.promotedCount ?? 0} striking-distance keywords to Tier B Weekly tracking.`
      );
      await load(bucket, search);
      router.refresh();
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePromote(
    keyword: string,
    tier: 'daily_priority' | 'weekly_standard'
  ) {
    setBusyKey(`${keyword}:${tier}`);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${projectId}/keywords/hybrid-tracker`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'promote_keyword', keyword, tier }),
        }
      );
      if (res.ok) {
        setNotice(
          `Added "${keyword}" to ${
            tier === 'daily_priority' ? 'Tier C Daily (Priority)' : 'Tier B Weekly'
          }.`
        );
        await load(bucket, search);
        router.refresh();
      } else {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setNotice(json.error ?? `Could not add "${keyword}".`);
      }
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="bg-white border border-[#E6E8EC] rounded-2xl p-5 mt-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-[#4361EE]" />
            <span>3-Tier Hybrid Unlimited Rank Tracker</span>
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Tier A tracks all Search Console queries daily for $0. Promote money keywords to Tier C Daily (OpenSERP/Serper) or Tier B Weekly (DataForSEO Standard Queue).
          </p>
        </div>
        <button
          type="button"
          disabled={busyKey === 'auto'}
          onClick={() => void handleAutoTier()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4361EE] text-white text-xs font-medium hover:bg-[#3651D4] cursor-pointer disabled:opacity-60"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {busyKey === 'auto' ? 'Promoting…' : 'Auto-Track Top 10 Striking Distance'}
        </button>
      </div>

      {/* Tier Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0]">
          <div className="text-[11px] font-medium text-[#065F46]">
            Tier A · Unlimited GSC Daily ($0/day)
          </div>
          <div className="text-lg font-bold text-[#065F46] tabular-nums mt-0.5">
            {data ? data.totalGscQueries.toLocaleString() : '—'} queries
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#EEF1FE] border border-[#C7D2FE]">
          <div className="text-[11px] font-medium text-[#3730A3]">
            Tier B · Weekly Standard Queue
          </div>
          <div className="text-lg font-bold text-[#3730A3] tabular-nums mt-0.5">
            {data ? data.counts.tierBWeekly : '—'} tracked · {data ? data.counts.striking : '—'} striking (#4-25)
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#FFF7ED] border border-[#FED7AA]">
          <div className="text-[11px] font-medium text-[#9A3412]">
            Tier C · Daily Priority (OpenSERP / Serper)
          </div>
          <div className="text-lg font-bold text-[#9A3412] tabular-nums mt-0.5">
            {data ? data.counts.tierCDaily : '—'} money keywords
          </div>
        </div>
      </div>

      {notice && (
        <div className="px-3 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          {notice}
        </div>
      )}

      {/* Search + Buckets */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {BUCKETS.map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => {
                setBucket(b.id);
                void load(b.id, search);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer border ${
                bucket === b.id
                  ? 'bg-[#4361EE] text-white border-[#4361EE]'
                  : 'bg-[#F9FAFB] text-[#374151] border-[#E6E8EC]'
              }`}
            >
              {b.label}
              {data && b.id !== 'all' ? ` (${data.counts[b.id]})` : ''}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load(bucket, search);
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter queries or URLs..."
            className="px-2.5 py-1 text-xs border border-[#E6E8EC] rounded-lg bg-[#F9FAFB]"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E6E8EC] text-xs cursor-pointer"
          >
            <Search className="w-3 h-3" />
          </button>
        </form>
      </div>

      {loading ? (
        <div className="text-xs text-[#6B7280] py-4">Loading unlimited Search Console queries…</div>
      ) : !data || data.queries.length === 0 ? (
        <div className="text-xs text-[#6B7280] py-4">
          No matching Search Console queries found yet. Sync GSC from Overview to populate Tier A.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[#E6E8EC]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FAFAFB] text-[#6B7280]">
              <tr>
                <th className="px-3 py-2 font-medium">Query &amp; Top URL</th>
                <th className="px-3 py-2 font-medium">Clicks (28d)</th>
                <th className="px-3 py-2 font-medium">Impr (28d)</th>
                <th className="px-3 py-2 font-medium">CTR</th>
                <th className="px-3 py-2 font-medium">Avg Pos</th>
                <th className="px-3 py-2 font-medium">Tier</th>
                <th className="px-3 py-2 font-medium text-right">Promote</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6E8EC]">
              {data.queries.slice(0, 40).map((row) => (
                <tr key={row.query} className="text-[#374151]">
                  <td className="px-3 py-2 max-w-xs">
                    <div className="font-medium text-[#111827] truncate">{row.query}</div>
                    <div className="text-[11px] text-[#6B7280] truncate">{row.topPage}</div>
                  </td>
                  <td className="px-3 py-2 tabular-nums font-medium">{row.clicks28d}</td>
                  <td className="px-3 py-2 tabular-nums">{row.impressions28d.toLocaleString()}</td>
                  <td className="px-3 py-2 tabular-nums">{row.ctrPct}%</td>
                  <td className="px-3 py-2 tabular-nums font-semibold">
                    #{row.avgPosition}
                    {row.positionDelta !== null && row.positionDelta !== 0 && (
                      <span
                        className={`ml-1 text-[10px] ${
                          row.positionDelta > 0 ? 'text-[#059669]' : 'text-[#B91C1C]'
                        }`}
                      >
                        {row.positionDelta > 0 ? `▲${row.positionDelta}` : `▼${Math.abs(row.positionDelta)}`}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] bg-[#F3F4F6] text-[#374151]">
                      {row.assignedTier === 'tier_c_daily'
                        ? 'Tier C · Daily'
                        : row.assignedTier === 'tier_b_weekly'
                          ? 'Tier B · Weekly'
                          : 'Tier A · $0 GSC'}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyKey === `${row.query}:daily_priority`}
                        onClick={() => void handlePromote(row.query, 'daily_priority')}
                        className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md border border-[#E6E8EC] text-[11px] hover:bg-[#F9FAFB] cursor-pointer"
                        title="Track Daily (Tier C Priority)"
                      >
                        <Zap className="w-2.5 h-2.5 text-[#D97706]" />
                        Daily
                      </button>
                      {!row.isManuallyTracked && (
                        <button
                          type="button"
                          disabled={busyKey === `${row.query}:weekly_standard`}
                          onClick={() => void handlePromote(row.query, 'weekly_standard')}
                          className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md border border-[#E6E8EC] text-[11px] hover:bg-[#F9FAFB] cursor-pointer"
                          title="Track Weekly (Tier B)"
                        >
                          <Plus className="w-2.5 h-2.5" />
                          Weekly
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
