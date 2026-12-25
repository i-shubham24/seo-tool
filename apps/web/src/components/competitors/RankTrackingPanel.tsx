'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowDown, ArrowUp, MapPin, Monitor, Pause, Play, Plus, RefreshCw, Smartphone, Trash2, TrendingUp } from 'lucide-react';
import { Select } from '@/components/ui/Select';
import type { RankTrackingData, RankTrackingKeyword } from '@/lib/rank-tracking';

const FREQUENCY_OPTIONS = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'monthly', label: 'Monthly' },
];
const DEVICE_OPTIONS = [
  { value: 'desktop', label: 'Desktop' },
  { value: 'mobile', label: 'Mobile', hint: 'Paid check' },
];

function Sparkline({ series }: { series: RankTrackingKeyword['series'] }) {
  const pts = series.filter((p) => p.position !== null) as Array<{ date: string; position: number }>;
  if (pts.length < 2) return <span className="text-[11px] text-[#9CA3AF]">—</span>;
  const w = 72;
  const h = 22;
  const max = Math.max(...pts.map((p) => p.position), 10);
  const step = w / (pts.length - 1);
  // Position 1 is at the top.
  const d = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${((p.position - 1) / Math.max(1, max - 1)) * (h - 2) + 1}`)
    .join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-label="Position trend" className="overflow-visible">
      <path d={d} fill="none" stroke="#4361EE" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function kdStyle(score: number): { backgroundColor: string; color: string } {
  if (score < 30) return { backgroundColor: '#D1FAE5', color: '#065F46' };
  if (score < 50) return { backgroundColor: '#FEF3C7', color: '#92400E' };
  if (score < 70) return { backgroundColor: '#FFEDD5', color: '#9A3412' };
  return { backgroundColor: '#FEE2E2', color: '#991B1B' };
}

function Change({ k }: { k: RankTrackingKeyword }) {
  const cur = k.latest?.position ?? null;
  const prev = k.previousPosition;
  if (!k.latest || prev === null) return <span className="text-[11px] text-[#9CA3AF]">new</span>;
  if (cur === null) return <span className="text-[11px] text-[#B91C1C]">lost</span>;
  const diff = prev - cur;
  if (diff === 0) return <span className="text-[11px] text-[#6B7280]">=</span>;
  return diff > 0 ? (
    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#047857]">
      <ArrowUp className="w-3 h-3" />
      {diff}
    </span>
  ) : (
    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#B91C1C]">
      <ArrowDown className="w-3 h-3" />
      {Math.abs(diff)}
    </span>
  );
}

export function RankTrackingPanel({
  projectId,
  defaultCountry,
  defaultLanguage,
  data,
}: {
  projectId: string;
  defaultCountry: string;
  defaultLanguage: string;
  data: RankTrackingData;
}) {
  const router = useRouter();
  const [keyword, setKeyword] = useState('');
  const [device, setDevice] = useState('desktop');
  const [frequency, setFrequency] = useState('daily');
  const [city, setCity] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const s = data.summary;

  async function call(url: string, method: string, body: unknown, ok: string, key: string) {
    setBusy(key);
    setMsg(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ kind: 'err', text: json.error ?? 'Request failed' });
        return false;
      }
      setMsg({ kind: 'ok', text: ok });
      router.refresh();
      return true;
    } finally {
      setBusy(null);
    }
  }

  async function addKeyword(e: React.FormEvent) {
    e.preventDefault();
    if (!keyword.trim()) return;
    const added = await call(
      `/api/agency/projects/${projectId}/keywords`,
      'POST',
      {
        keyword: keyword.trim(),
        country: defaultCountry,
        language: defaultLanguage,
        device,
        trackFrequency: frequency,
        maxDepth: 20,
        ...(city.trim() ? { locationName: city.trim() } : {}),
      },
      `Tracking “${keyword.trim()}”. It is checked on the next run, or use Check now.`,
      'add'
    );
    if (added) {
      setKeyword('');
      setCity('');
    }
  }

  const patch = (id: string, body: Record<string, unknown>, ok: string) =>
    call(`/api/agency/projects/${projectId}/keywords`, 'PATCH', { id, ...body }, ok, id);

  const tiles: Array<[string, string, string?]> = [
    ['Tracked', String(s.active), `${s.daily} daily`],
    ['Avg position', s.avgPosition !== null ? `#${s.avgPosition}` : '—'],
    ['Top 3 / 10 / 20', `${s.top3} / ${s.top10} / ${s.top20}`, s.notRanking ? `${s.notRanking} not in top 20` : undefined],
    ['Visibility', `${s.visibilityPct}%`, 'share of possible clicks'],
    ['Last change', `${s.improved}↑ ${s.declined}↓`, 'vs previous check'],
  ];

  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-[#4361EE]" />
            Rank tracking
          </h2>
          <p className="text-xs text-[#6B7280] mt-1 max-w-2xl">
            Google positions checked daily at 04:00 UTC for daily keywords. Desktop checks use free
            OpenSERP first; city-level and mobile checks use Serper or the DataForSEO standard queue
            within the monthly budget.
          </p>
        </div>
        <button
          type="button"
          disabled={busy === 'all' || data.keywords.length === 0}
          onClick={() =>
            void call(`/api/agency/projects/${projectId}/serp-check`, 'POST', {}, 'Rank check queued. Results appear in a minute or two.', 'all')
          }
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy === 'all' ? 'animate-spin' : ''}`} />
          Check due keywords now
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        {tiles.map(([label, value, hint]) => (
          <div key={label} className="mini-tile p-3 rounded-xl bg-[#F9FAFB] tabular-nums">
            <div className="text-[11px] text-[#6B7280]">{label}</div>
            <div className="text-lg font-semibold mt-0.5 text-[#111827]">{value}</div>
            {hint && <div className="text-[10px] text-[#9CA3AF] mt-0.5">{hint}</div>}
          </div>
        ))}
      </div>

      <form onSubmit={(e) => void addKeyword(e)} className="flex flex-wrap gap-2 mb-3">
        <input
          type="text"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="Keyword to track, e.g. truck tail lifts melbourne"
          className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
        />
        <input
          type="text"
          value={city}
          onChange={(e) => setCity(e.target.value)}
          placeholder="City (optional): Melbourne,Victoria,Australia"
          className="w-64 px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
        />
        <Select value={device} onChange={setDevice} options={DEVICE_OPTIONS} ariaLabel="Device" size="sm" className="w-32" />
        <Select value={frequency} onChange={setFrequency} options={FREQUENCY_OPTIONS} ariaLabel="Check frequency" size="sm" className="w-36" />
        <button
          type="submit"
          disabled={busy === 'add' || !keyword.trim()}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] disabled:opacity-60 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Track
        </button>
      </form>

      {msg && (
        <div
          className={`mb-3 px-3 py-2 rounded-xl text-xs ${
            msg.kind === 'ok'
              ? 'bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]'
              : 'bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B]'
          }`}
        >
          {msg.text}
        </div>
      )}

      {data.keywords.length === 0 ? (
        <p className="text-xs text-[#6B7280] py-6 text-center">
          No keywords tracked yet. Add one above, or click Track next to a keyword idea.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-[#6B7280] border-b border-[#F3F4F6]">
                <th className="py-2 pr-3 font-medium">Keyword</th>
                <th className="py-2 pr-3 font-medium">Position</th>
                <th className="py-2 pr-3 font-medium">Change</th>
                <th className="py-2 pr-3 font-medium">Best</th>
                <th className="py-2 pr-3 font-medium" title="Keyword difficulty 0–100 from the strength of the current top 10">KD</th>
                <th className="py-2 pr-3 font-medium">Trend</th>
                <th className="py-2 pr-3 font-medium">Ranking page</th>
                <th className="py-2 pr-3 font-medium">Checks</th>
                <th className="py-2 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.keywords.map((k) => (
                <tr key={k.id} className={`border-b border-[#F3F4F6] align-middle ${k.isActive ? '' : 'opacity-50'}`}>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-[#111827]">{k.keyword}</div>
                    <div className="flex items-center gap-2 mt-0.5 text-[10px] text-[#6B7280]">
                      <span className="inline-flex items-center gap-0.5">
                        {k.device === 'mobile' ? <Smartphone className="w-3 h-3" /> : <Monitor className="w-3 h-3" />}
                        {k.device}
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <MapPin className="w-3 h-3" />
                        {k.locationName ?? k.country}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums font-semibold text-[#111827]">
                    {k.latest ? (k.latest.position !== null ? `#${k.latest.position}` : '>20') : 'Not checked'}
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums">
                    <Change k={k} />
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-[#4B5563]">
                    {k.bestPosition !== null ? `#${k.bestPosition}` : '—'}
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums">
                    {k.difficulty !== null ? (
                      <span
                        className="inline-block px-1.5 py-0.5 rounded-md text-[11px] font-medium"
                        style={kdStyle(k.difficulty)}
                      >
                        {k.difficulty}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy === `kd-${k.id}`}
                        onClick={() =>
                          void call(
                            `/api/agency/projects/${projectId}/keyword-difficulty`,
                            'POST',
                            { keywords: [k.keyword] },
                            `Difficulty checked for “${k.keyword}”.`,
                            `kd-${k.id}`
                          )
                        }
                        className="text-[11px] text-[#4361EE] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        {busy === `kd-${k.id}` ? '…' : 'Check'}
                      </button>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <Sparkline series={k.series} />
                  </td>
                  <td className="py-2.5 pr-3 max-w-[220px]">
                    {k.latest?.url ? (
                      <a
                        href={k.latest.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate block text-[#4361EE] hover:underline"
                      >
                        {k.latest.url.replace(/^https?:\/\/(www\.)?[^/]+/, '') || '/'}
                      </a>
                    ) : (
                      <span className="text-[#9CA3AF]">—</span>
                    )}
                    {k.latest && (
                      <div className="text-[10px] text-[#9CA3AF]">
                        {k.latest.date} · {k.latest.source}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <Select
                      value={k.trackFrequency}
                      onChange={(v) => void patch(k.id, { trackFrequency: v }, `“${k.keyword}” is now checked ${v}.`)}
                      options={FREQUENCY_OPTIONS}
                      ariaLabel={`Check frequency for ${k.keyword}`}
                      size="sm"
                      className="w-32"
                      disabled={busy === k.id}
                    />
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      title="Check now"
                      disabled={busy === k.id}
                      onClick={() =>
                        void call(
                          `/api/agency/projects/${projectId}/serp-check`,
                          'POST',
                          { keywordIds: [k.id] },
                          `Checking “${k.keyword}” now.`,
                          k.id
                        )
                      }
                      className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title={k.isActive ? 'Pause tracking' : 'Resume tracking'}
                      disabled={busy === k.id}
                      onClick={() =>
                        void patch(k.id, { isActive: !k.isActive }, k.isActive ? 'Tracking paused.' : 'Tracking resumed.')
                      }
                      className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
                    >
                      {k.isActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      title="Stop tracking and delete history"
                      disabled={busy === k.id}
                      onClick={() => {
                        if (!window.confirm(`Stop tracking “${k.keyword}” and delete its rank history?`)) return;
                        void call(`/api/agency/projects/${projectId}/keywords`, 'DELETE', { id: k.id }, 'Keyword removed.', k.id);
                      }}
                      className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
