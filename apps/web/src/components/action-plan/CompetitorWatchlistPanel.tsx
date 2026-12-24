'use client';

import { useEffect, useState } from 'react';
import { Eye, Plus, RefreshCw, Trash2 } from 'lucide-react';

interface WatchRow {
  id: string;
  competitorDomain: string;
  watchUrl: string;
  label: string;
  lastTitle: string | null;
  lastWordCount: number | null;
  lastCheckedAt: string | null;
}

interface WatchSnapshot {
  id: string;
  watchId: string;
  pageTitle: string | null;
  wordCount: number;
  changedFromPrev: boolean;
  diffSummary: string | null;
  capturedAt: string;
}

export function CompetitorWatchlistPanel({ projectId }: { projectId: string }) {
  const [watches, setWatches] = useState<WatchRow[]>([]);
  const [snapshots, setSnapshots] = useState<WatchSnapshot[]>([]);
  const [watchUrl, setWatchUrl] = useState('');
  const [label, setLabel] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadWatches() {
    const res = await fetch(`/api/agency/projects/${projectId}/watchlist`);
    if (!res.ok) return;
    const json = (await res.json()) as {
      watches: WatchRow[];
      snapshots: WatchSnapshot[];
    };
    setWatches(json.watches ?? []);
    setSnapshots(json.snapshots ?? []);
  }

  useEffect(() => {
    void loadWatches();
  }, [projectId]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!watchUrl.trim()) return;
    setSubmitting(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/watchlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          watchUrl: watchUrl.trim(),
          label: label.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErr(json.error ?? 'Failed to add competitor watch.');
        return;
      }
      setWatchUrl('');
      setLabel('');
      setMsg('Competitor page added and baseline captured.');
      await loadWatches();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCheck(watchId: string) {
    setCheckingId(watchId);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/watchlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ watchId }),
      });
      const json = (await res.json()) as { changed?: boolean; error?: string };
      if (!res.ok) {
        setErr(json.error ?? 'Check failed.');
        return;
      }
      setMsg(
        json.changed
          ? 'Change detected! Snapshot logged below.'
          : 'Checked — no meaningful changes detected.'
      );
      await loadWatches();
    } finally {
      setCheckingId(null);
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/agency/projects/${projectId}/watchlist`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) await loadWatches();
  }

  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
      <div className="border-b border-[#E6E8EC] pb-3">
        <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
          <Eye className="w-4 h-4 text-[#4361EE]" />
          Competitor watchlist
        </h2>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Track key competitor pages for title, H1, schema, or content updates (also receives live ChangeDetection.io webhooks).
        </p>
      </div>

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

      <form onSubmit={(e) => void handleAdd(e)} className="flex flex-wrap gap-2">
        <input
          type="url"
          required
          value={watchUrl}
          onChange={(e) => setWatchUrl(e.target.value)}
          placeholder="https://www.maxiparts.com.au/"
          className="flex-1 min-w-[220px] px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
        />
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label (optional)"
          className="w-48 px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
        />
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
        >
          <Plus className="w-3.5 h-3.5" />
          {submitting ? 'Adding...' : 'Watch Page'}
        </button>
      </form>

      {watches.length === 0 ? (
        <p className="text-xs text-[#6B7280]">No competitor pages watched yet.</p>
      ) : (
        <div className="space-y-2.5">
          {watches.map((w) => (
            <div
              key={w.id}
              className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-0">
                <div className="font-medium text-[#111827] truncate">{w.label}</div>
                <div className="text-[11px] text-[#6B7280] truncate">{w.watchUrl}</div>
                <div className="text-[11px] text-[#6B7280] mt-0.5 tabular-nums">
                  {w.lastWordCount ?? 0} words · Last title: {w.lastTitle ?? '—'}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={checkingId === w.id}
                  onClick={() => void handleCheck(w.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E6E8EC] bg-white hover:bg-[#F9FAFB] text-[#111827] cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className="w-3 h-3" />
                  {checkingId === w.id ? 'Checking...' : 'Check Now'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(w.id)}
                  className="p-1.5 rounded-lg border border-[#E6E8EC] text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {snapshots.length > 0 && (
        <div className="pt-2 border-t border-[#E6E8EC] space-y-1.5">
          <h3 className="text-xs font-semibold text-[#111827]">Recent snapshots</h3>
          <div className="divide-y divide-[#F3F4F6]">
            {snapshots.slice(0, 8).map((s) => (
              <div
                key={s.id}
                className="py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <span className="text-[#374151]">{s.diffSummary ?? 'Snapshot captured'}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {s.changedFromPrev && (
                    <span className="px-2 py-0.5 rounded-full bg-[#FFFBEB] text-[#92400E]">
                      Changed
                    </span>
                  )}
                  <span className="text-[#6B7280] tabular-nums">
                    {new Date(s.capturedAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
