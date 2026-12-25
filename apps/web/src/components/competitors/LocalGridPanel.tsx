'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MapPin, Play, Search, Store } from 'lucide-react';
import { Select } from '@/components/ui/Select';
import { stableDate, stableDateTime } from '@/lib/stable-format';

export interface LocalGridScanView {
  id: string;
  keyword: string;
  businessName: string;
  businessCid: string | null;
  centerLat: number;
  centerLng: number;
  gridSize: number;
  spacingKm: string;
  pointsJson: Array<{
    row: number;
    col: number;
    rank: number | null;
    top: Array<{ title: string; rank: number; rating: number | null }>;
  }>;
  competitorsJson: Array<{ title: string; top3Count: number; avgRank: number }>;
  avgRank: string | null;
  foundPoints: number;
  top3Points: number;
  costMicroUsd: number;
  createdAt: string;
}

interface Business {
  title: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  cid: string | null;
  website: string | null;
  rating?: number | null;
  ratingCount?: number | null;
}

const GRID_OPTIONS = [
  { value: '3', label: '3 × 3', hint: '9 points ≈ $0.03' },
  { value: '5', label: '5 × 5', hint: '25 points ≈ $0.08' },
  { value: '7', label: '7 × 7', hint: '49 points ≈ $0.15' },
];
const SPACING_OPTIONS = ['0.5', '1', '2', '3', '5'].map((v) => ({ value: v, label: `${v} km apart` }));

function cellStyle(rank: number | null): { bg: string; fg: string } {
  if (rank === null) return { bg: '#FEE2E2', fg: '#991B1B' };
  if (rank <= 3) return { bg: '#10B981', fg: '#FFFFFF' };
  if (rank <= 10) return { bg: '#FCD34D', fg: '#78350F' };
  return { bg: '#FDBA74', fg: '#7C2D12' };
}

export function LocalGridPanel({
  projectId,
  projectName,
  scans,
}: {
  projectId: string;
  projectName: string;
  scans: LocalGridScanView[];
}) {
  const router = useRouter();
  const latest = scans[0];
  const [business, setBusiness] = useState<Business | null>(
    latest
      ? {
          title: latest.businessName,
          address: null,
          lat: latest.centerLat,
          lng: latest.centerLng,
          cid: latest.businessCid,
          website: null,
        }
      : null
  );
  const [query, setQuery] = useState(projectName);
  const [matches, setMatches] = useState<Business[]>([]);
  const [keyword, setKeyword] = useState(latest?.keyword ?? '');
  const [gridSize, setGridSize] = useState('5');
  const [spacing, setSpacing] = useState('2');
  const [selectedId, setSelectedId] = useState<string | null>(latest?.id ?? null);
  const [busy, setBusy] = useState<'find' | 'scan' | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const selected = useMemo(() => scans.find((s) => s.id === selectedId) ?? latest, [scans, selectedId, latest]);

  async function post(body: unknown) {
    const res = await fetch(`/api/agency/projects/${projectId}/local-grid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? 'Request failed');
    return json;
  }

  async function find() {
    setBusy('find');
    setMsg(null);
    try {
      const json = (await post({ action: 'find', query })) as { places: Business[] };
      const usable = json.places.filter((p) => p.lat !== null && p.lng !== null);
      setMatches(usable);
      if (usable.length === 0) setMsg({ kind: 'err', text: 'No Google Maps listing found for that name.' });
    } catch (e) {
      setMsg({ kind: 'err', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function scan() {
    if (!business || business.lat === null || business.lng === null || !keyword.trim()) return;
    setBusy('scan');
    setMsg(null);
    try {
      const json = (await post({
        action: 'scan',
        keyword: keyword.trim(),
        business: {
          name: business.title,
          cid: business.cid,
          website: business.website,
          lat: business.lat,
          lng: business.lng,
        },
        gridSize: Number(gridSize),
        spacingKm: Number(spacing),
      })) as { scan: LocalGridScanView };
      setSelectedId(json.scan.id);
      setMsg({ kind: 'ok', text: `Scan finished: ${json.scan.foundPoints} of ${json.scan.gridSize ** 2} points found you.` });
      router.refresh();
    } catch (e) {
      setMsg({ kind: 'err', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const size = selected?.gridSize ?? 0;
  const cells = selected
    ? [...selected.pointsJson].sort((a, b) => a.row - b.row || a.col - b.col)
    : [];
  const center = Math.floor(size / 2);

  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 mb-5">
      <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
        <MapPin className="w-4 h-4 text-[#4361EE]" />
        Local map grid
      </h2>
      <p className="text-xs text-[#6B7280] mt-1 mb-4 max-w-2xl">
        Searches Google Maps for a keyword from a grid of points around the business, to show where it
        appears in the map pack across its service area. Uses Serper Maps (3 credits per point) within the
        monthly budget.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-3">
          <div>
            <div className="text-[11px] font-medium text-[#6B7280] mb-1">Business</div>
            {business ? (
              <div className="flex items-start justify-between gap-2 p-3 rounded-xl bg-[#F9FAFB]">
                <div className="text-xs">
                  <div className="font-medium text-[#111827] flex items-center gap-1">
                    <Store className="w-3.5 h-3.5" />
                    {business.title}
                  </div>
                  {business.address && <div className="text-[#6B7280] mt-0.5">{business.address}</div>}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBusiness(null);
                    setMatches([]);
                  }}
                  className="text-[11px] text-[#4361EE] hover:underline cursor-pointer"
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Business name as on Google Maps"
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
                  />
                  <button
                    type="button"
                    disabled={busy === 'find' || query.trim().length < 2}
                    onClick={() => void find()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium bg-white border border-[#D1D5DB] hover:bg-[#F9FAFB] disabled:opacity-60 cursor-pointer"
                  >
                    <Search className="w-3.5 h-3.5" />
                    Find
                  </button>
                </div>
                {matches.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {matches.map((m) => (
                      <li key={`${m.cid}-${m.title}`}>
                        <button
                          type="button"
                          onClick={() => setBusiness(m)}
                          className="w-full text-left p-2.5 rounded-xl bg-[#F9FAFB] hover:bg-[#F3F4F6] text-xs cursor-pointer"
                        >
                          <div className="font-medium text-[#111827]">{m.title}</div>
                          <div className="text-[#6B7280]">{m.address}</div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          <div>
            <div className="text-[11px] font-medium text-[#6B7280] mb-1">Keyword</div>
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="e.g. truck parts"
              className="w-full px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
            />
          </div>
          <div className="flex gap-2">
            <Select value={gridSize} onChange={setGridSize} options={GRID_OPTIONS} ariaLabel="Grid size" size="sm" className="flex-1" />
            <Select value={spacing} onChange={setSpacing} options={SPACING_OPTIONS} ariaLabel="Point spacing" size="sm" className="flex-1" />
          </div>
          <button
            type="button"
            disabled={busy === 'scan' || !business || !keyword.trim()}
            onClick={() => void scan()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-60 cursor-pointer"
          >
            <Play className={`w-3.5 h-3.5 ${busy === 'scan' ? 'animate-pulse' : ''}`} />
            {busy === 'scan' ? 'Scanning…' : 'Run grid scan'}
          </button>
          {msg && (
            <div
              className={`px-3 py-2 rounded-xl text-xs ${
                msg.kind === 'ok'
                  ? 'bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]'
                  : 'bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B]'
              }`}
            >
              {msg.text}
            </div>
          )}

          {scans.length > 1 && (
            <div>
              <div className="text-[11px] font-medium text-[#6B7280] mb-1">Previous scans</div>
              <Select
                value={selected?.id ?? ''}
                onChange={setSelectedId}
                options={scans.map((s) => ({
                  value: s.id,
                  label: `${s.keyword} · ${s.gridSize}×${s.gridSize}`,
                  hint: stableDate(s.createdAt),
                }))}
                ariaLabel="Previous scans"
                size="sm"
                className="w-full"
              />
            </div>
          )}
        </div>

        <div className="lg:col-span-7 min-w-0">
          {!selected ? (
            <div className="h-full min-h-[200px] flex items-center justify-center text-xs text-[#6B7280] rounded-xl bg-[#F9FAFB] p-6 text-center">
              Find the business, enter a keyword and run a scan to see its map-pack position across the area.
            </div>
          ) : (
            <div className="flex flex-col 2xl:flex-row gap-5">
              <div>
                <div
                  className="grid gap-1.5"
                  style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))`, width: size * 42 }}
                >
                  {cells.map((c) => {
                    const st = cellStyle(c.rank);
                    const isCenter = c.row === center && c.col === center;
                    return (
                      <div
                        key={`${c.row}-${c.col}`}
                        title={
                          c.top.length
                            ? `Top here: ${c.top.map((t) => `#${t.rank} ${t.title}`).join(', ')}`
                            : 'No results'
                        }
                        className={`h-9 rounded-full flex items-center justify-center text-[11px] font-semibold tabular-nums ${
                          isCenter ? 'ring-2 ring-offset-1 ring-[#111827]' : ''
                        }`}
                        style={{ backgroundColor: st.bg, color: st.fg }}
                      >
                        {c.rank ?? '20+'}
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 mt-3 text-[10px] text-[#6B7280]">
                  <span><span className="inline-block w-2 h-2 rounded-full bg-[#10B981] mr-1" />1–3</span>
                  <span><span className="inline-block w-2 h-2 rounded-full bg-[#FCD34D] mr-1" />4–10</span>
                  <span><span className="inline-block w-2 h-2 rounded-full bg-[#FDBA74] mr-1" />11–20</span>
                  <span><span className="inline-block w-2 h-2 rounded-full bg-[#FEE2E2] mr-1" />not found</span>
                </div>
              </div>
              <div className="flex-1 min-w-0 text-xs space-y-3">
                <div>
                  <div className="font-medium text-[#111827]">“{selected.keyword}”</div>
                  <div className="text-[#6B7280]">
                    {selected.gridSize}×{selected.gridSize} grid, {Number(selected.spacingKm)} km apart ·{' '}
                    {stableDateTime(selected.createdAt)}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <div className="p-2 rounded-lg bg-[#F9FAFB]">
                    <div className="text-[10px] text-[#6B7280]">Avg rank</div>
                    <div className="font-semibold">{selected.avgRank ? `#${Number(selected.avgRank)}` : '—'}</div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#F9FAFB]">
                    <div className="text-[10px] text-[#6B7280]">In top 3</div>
                    <div className="font-semibold">
                      {selected.top3Points}/{selected.gridSize ** 2}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#F9FAFB]">
                    <div className="text-[10px] text-[#6B7280]">Found</div>
                    <div className="font-semibold">
                      {selected.foundPoints}/{selected.gridSize ** 2}
                    </div>
                  </div>
                </div>
                {selected.competitorsJson.length > 0 && (
                  <div>
                    <div className="text-[11px] font-medium text-[#6B7280] mb-1">Most often in the top 3</div>
                    <ul className="space-y-1">
                      {selected.competitorsJson.map((c) => (
                        <li key={c.title} className="flex justify-between gap-2">
                          <span className="truncate">{c.title}</span>
                          <span className="text-[#6B7280] whitespace-nowrap tabular-nums">
                            top 3 at {c.top3Count} · avg #{c.avgRank}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="text-[10px] text-[#9CA3AF]">Cost ${(selected.costMicroUsd / 1e6).toFixed(3)}</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
