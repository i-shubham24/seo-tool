'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  Bot,
  Eye,
  Loader2,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import type { AppRole } from '@seo/db/schema';

interface MonitorItem {
  id: string;
  promptText: string;
  enginesJson: string[];
  createdAt: string;
}

interface PromptRunItem {
  id: string;
  monitorId: string;
  engine: string;
  brandMentioned: boolean;
  citationUrlsJson: string[];
  competitorMentionsJson: string[];
  sentiment: string;
  excerpt: string;
  checkedAt: string;
}

interface WatchItem {
  id: string;
  competitorDomain: string;
  watchUrl: string;
  label: string;
  lastTitle: string | null;
  lastWordCount: number | null;
  lastCheckedAt: string | null;
}

interface SnapshotItem {
  id: string;
  watchId: string;
  pageTitle: string | null;
  wordCount: number;
  changedFromPrev: boolean;
  diffSummary: string;
  capturedAt: string;
}

interface GeoSovAnalysis {
  headline: string;
  strategicSummary: string;
  winningPlays: Array<{
    priority: 'high' | 'medium' | 'low';
    playType: string;
    title: string;
    targetPrompt: string;
    actionSteps: string[];
  }>;
}

interface GeoSovClientProps {
  user: { name: string; email: string; role: AppRole };
  organization: {
    id: string;
    name: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  project: {
    id: string;
    name: string;
    domain: string;
    normalizedDomain: string;
  };
  initialMonitors: MonitorItem[];
  initialRuns: PromptRunItem[];
  initialWatches: WatchItem[];
  initialSnapshots: SnapshotItem[];
}

export function GeoSovClient({
  user,
  organization,
  project,
  initialMonitors,
  initialRuns,
  initialWatches,
  initialSnapshots,
}: GeoSovClientProps) {
  const [monitors, setMonitors] = useState<MonitorItem[]>(initialMonitors);
  const [runs, setRuns] = useState<PromptRunItem[]>(initialRuns);
  const [watches, setWatches] = useState<WatchItem[]>(initialWatches);
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>(initialSnapshots);

  const [promptInput, setPromptInput] = useState('');
  const [watchUrlInput, setWatchUrlInput] = useState('');
  const [watchLabelInput, setWatchLabelInput] = useState('');

  const [runningPrompts, setRunningPrompts] = useState(false);
  const [checkingWatches, setCheckingWatches] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<GeoSovAnalysis | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sovStats = useMemo(() => {
    const total = runs.length;
    const mentioned = runs.filter((r) => r.brandMentioned).length;
    const pct = total > 0 ? Math.round((mentioned / total) * 100) : 0;
    const shifts = snapshots.filter((s) => s.changedFromPrev).length;
    return { total, mentioned, pct, shifts };
  }, [runs, snapshots]);

  const monitorMap = useMemo(() => {
    return new Map(monitors.map((m) => [m.id, m.promptText]));
  }, [monitors]);

  async function refreshAll() {
    const res = await fetch(`/api/agency/projects/${project.id}/geo`);
    if (!res.ok) return;
    const json = await res.json();
    if (Array.isArray(json.monitors)) setMonitors(json.monitors);
    if (Array.isArray(json.runs)) setRuns(json.runs);
    if (Array.isArray(json.watches)) setWatches(json.watches);
    if (Array.isArray(json.snapshots)) setSnapshots(json.snapshots);
  }

  async function handleAddMonitor(e: React.FormEvent) {
    e.preventDefault();
    if (!promptInput.trim()) return;
    setErrorMsg(null);
    const res = await fetch(`/api/agency/projects/${project.id}/geo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_monitor',
        promptText: promptInput.trim(),
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error ?? 'Failed to add prompt monitor');
      return;
    }
    setPromptInput('');
    await refreshAll();
    setStatusMsg('Prompt added to AI visibility watchlist.');
  }

  async function handleRunMonitors() {
    setRunningPrompts(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/geo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_monitors' }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Failed to run GEO prompt checks');
        return;
      }
      await refreshAll();
      setStatusMsg(
        `Evaluated ${(json.runs ?? []).length} AI answer checks across configured engines.`
      );
    } finally {
      setRunningPrompts(false);
    }
  }

  async function handleAddWatch(e: React.FormEvent) {
    e.preventDefault();
    if (!watchUrlInput.trim()) return;
    setErrorMsg(null);
    const res = await fetch(`/api/agency/projects/${project.id}/geo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_watch',
        watchUrl: watchUrlInput.trim(),
        label: watchLabelInput.trim() || 'Core Landing Page',
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error ?? 'Invalid or blocked watch URL');
      return;
    }
    setWatchUrlInput('');
    setWatchLabelInput('');
    await refreshAll();
    setStatusMsg('Competitor URL added to Change Radar.');
  }

  async function handleCheckWatches() {
    setCheckingWatches(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/geo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'check_watches' }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Failed to capture competitor snapshots');
        return;
      }
      await refreshAll();
      setStatusMsg(
        `Captured ${(json.snapshots ?? []).length} SSRF-validated page snapshot(s).`
      );
    } finally {
      setCheckingWatches(false);
    }
  }

  async function handleAnalyzeSov() {
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/geo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'analyze_sov' }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? 'AI GEO analysis failed');
        return;
      }
      setAnalysis(json.analysis as GeoSovAnalysis);
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleDelete(type: 'monitor' | 'watch', id: string) {
    const res = await fetch(`/api/agency/projects/${project.id}/geo`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, id }),
    });
    if (res.ok) {
      await refreshAll();
    }
  }

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor="#E85D3F"
      user={user}
      activeOrgId={organization.id}
    >
      {/* Header & Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <Link
            href={`/agency/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Overview
          </Link>
          <div>
            <h1 className="text-base font-semibold text-[#111827]">
              {project.name} — AI Visibility (GEO) & Change Radar
            </h1>
            <p className="text-xs text-[#6B7280]">{project.domain}</p>
          </div>
        </div>

        <div className="inline-flex flex-wrap rounded-xl bg-white border border-[#E6E8EC] p-0.5 text-xs">
          <Link
            href={`/agency/projects/${project.id}`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Overview
          </Link>
          <Link
            href={`/agency/projects/${project.id}/health`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Site Health
          </Link>
          <Link
            href={`/agency/projects/${project.id}/competitors`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Competitors & Gap
          </Link>
          <Link
            href={`/agency/projects/${project.id}/backlinks`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Backlinks
          </Link>
          <Link
            href={`/agency/projects/${project.id}/geo`}
            className="px-2.5 py-1 rounded-lg bg-[#F3F4F6] text-[#111827] font-medium whitespace-nowrap"
          >
            AI Visibility
          </Link>
          <Link
            href={`/agency/projects/${project.id}/briefs`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Content Briefs
          </Link>
          <Link
            href={`/agency/projects/${project.id}/reports`}
            className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Reports
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl px-5 py-4 mb-5 grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <div className="text-[11px] text-[#6B7280]">AI Share-of-Voice</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-[#E85D3F]">
            {sovStats.pct}%
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280]">Brand Citations Recorded</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {sovStats.mentioned} / {sovStats.total}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280]">Monitored Prompts</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {monitors.length}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280]">Competitor Shifts Detected</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {sovStats.shifts}
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Off-Site AI Prompt Monitor + Runs */}
        <div className="xl:col-span-7 space-y-5">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-[#E85D3F]" />
                <h2 className="text-sm font-semibold text-[#111827]">
                  AI Answer Engine Prompt Tracker (GEO)
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={runningPrompts || monitors.length === 0}
                  onClick={handleRunMonitors}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#E85D3F] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {runningPrompts ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>Run Checks</span>
                </button>
                <button
                  type="button"
                  disabled={analyzing || runs.length === 0}
                  onClick={handleAnalyzeSov}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {analyzing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>AI GEO Strategy</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleAddMonitor} className="mt-4 flex gap-2">
              <input
                type="text"
                required
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="e.g., best dental implants provider near me"
                className="flex-1 px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Prompt</span>
              </button>
            </form>

            {monitors.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {monitors.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F9FAFB] text-xs"
                  >
                    <span className="font-medium text-[#111827] truncate">
                      {m.promptText}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] text-[#6B7280]">
                        {m.enginesJson.join(', ')}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDelete('monitor', m.id)}
                        className="text-[#9CA3AF] hover:text-[#DC2626] cursor-pointer"
                        aria-label="Remove monitor"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {analysis && (
              <div className="mt-4 p-4 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC] space-y-2.5 text-xs">
                <div className="font-semibold text-[#111827]">{analysis.headline}</div>
                <p className="text-[#4B5563]">{analysis.strategicSummary}</p>
                <div className="space-y-2 pt-1">
                  {analysis.winningPlays.map((play, idx) => (
                    <div key={idx} className="p-2.5 rounded-lg bg-white border border-[#E6E8EC]">
                      <div className="font-medium text-[#111827]">
                        [{play.priority.toUpperCase()}] {play.title}
                      </div>
                      <ul className="list-disc list-inside text-[11px] text-[#4B5563] mt-1">
                        {play.actionSteps.map((st, sIdx) => (
                          <li key={sIdx}>{st}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {runs.length > 0 && (
              <div className="mt-4 pt-4 border-t border-[#E6E8EC] space-y-2 text-xs">
                <h3 className="text-xs font-semibold text-[#374151]">
                  Recent Citation Checks
                </h3>
                {runs.slice(0, 12).map((r) => (
                  <div
                    key={r.id}
                    className="p-3 rounded-xl border border-[#E6E8EC] bg-[#F9FAFB] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#111827] truncate">
                        {monitorMap.get(r.monitorId) ?? 'Monitored Prompt'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="px-2 py-0.5 rounded-full bg-white border border-[#E6E8EC] text-[10px]">
                          {r.engine}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                            r.brandMentioned
                              ? 'bg-[#ECFDF5] text-[#059669]'
                              : 'bg-[#FEF2F2] text-[#B91C1C]'
                          }`}
                        >
                          {r.brandMentioned ? 'Brand Cited' : 'Missed'}
                        </span>
                      </div>
                    </div>
                    <p className="text-[11px] text-[#4B5563]">{r.excerpt}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Competitor Change Radar */}
        <div className="xl:col-span-5 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
            <div className="flex items-center gap-2">
              <Radar className="w-4 h-4 text-[#4F7CAC]" />
              <h2 className="text-sm font-semibold text-[#111827]">
                Competitor Change Radar
              </h2>
            </div>
            <button
              type="button"
              disabled={checkingWatches || watches.length === 0}
              onClick={handleCheckWatches}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              {checkingWatches ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Scan All Pages</span>
            </button>
          </div>

          <form onSubmit={handleAddWatch} className="space-y-2">
            <input
              type="url"
              required
              value={watchUrlInput}
              onChange={(e) => setWatchUrlInput(e.target.value)}
              placeholder="https://competitor.com/pricing"
              className="w-full px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={watchLabelInput}
                onChange={(e) => setWatchLabelInput(e.target.value)}
                placeholder="Label (e.g., Competitor Pricing Page)"
                className="flex-1 px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#E85D3F] text-white text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Watch URL</span>
              </button>
            </div>
          </form>

          {watches.length > 0 && (
            <div className="space-y-2 text-xs">
              {watches.map((w) => (
                <div
                  key={w.id}
                  className="p-3 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC] flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#111827] truncate">
                      {w.label || w.competitorDomain}
                    </div>
                    <div className="text-[11px] text-[#2563EB] truncate">
                      {w.watchUrl}
                    </div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5">
                      {w.lastTitle
                        ? `${w.lastTitle} (${w.lastWordCount ?? 0} words)`
                        : 'Pending initial snapshot'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete('watch', w.id)}
                    className="text-[#9CA3AF] hover:text-[#DC2626] cursor-pointer shrink-0"
                    aria-label="Remove watch"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {snapshots.length > 0 && (
            <div className="pt-3 border-t border-[#E6E8EC] space-y-2 text-xs">
              <h3 className="text-xs font-semibold text-[#374151] flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[#E85D3F]" />
                <span>Snapshot & Diff Timeline</span>
              </h3>
              {snapshots.slice(0, 10).map((s) => (
                <div
                  key={s.id}
                  className="p-2.5 rounded-xl border border-[#E6E8EC] bg-white space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#111827] truncate">
                      {s.pageTitle ?? 'Captured Snapshot'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                        s.changedFromPrev
                          ? 'bg-[#FFF4ED] text-[#C2410C]'
                          : 'bg-[#F3F4F6] text-[#6B7280]'
                      }`}
                    >
                      {s.changedFromPrev ? 'Shift Detected' : 'Baseline / Match'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#4B5563]">{s.diffSummary}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
