'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Radar,
  Swords,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { CompetitorWatchlistPanel } from '@/components/action-plan/CompetitorWatchlistPanel';
import type { AppRole } from '@seo/db/schema';

export interface SeoTaskRow {
  id: string;
  projectId: string;
  title: string;
  description: string | null;
  category: string;
  priority: string;
  status: string;
  effort: string;
  source: string;
  targetUrl: string | null;
  targetKeyword: string | null;
  competitorDomain: string | null;
  assigneeName: string | null;
  weekBucket: string;
  dueDate: string | null;
  clientVisible: boolean;
  completedAt: string | null;
  createdAt: string;
}

export interface BattlecardRow {
  id: string;
  competitorDomain: string;
  comparisonJson: {
    clientDomain?: string;
    competitorDomain?: string;
    authority?: {
      client?: { openPageRank: number | null; globalRank: number | null; referringDomains: number | null };
      competitor?: { openPageRank: number | null; globalRank: number | null; referringDomains: number | null };
    };
    cwvMobile?: {
      client?: { performanceScore: number; lcpMs: number | null; cls: number | null; ttfbMs: number | null } | null;
      competitor?: { performanceScore: number; lcpMs: number | null; cls: number | null; ttfbMs: number | null } | null;
    };
    onPage?: {
      client?: Record<string, unknown>;
      competitor?: Record<string, unknown>;
    };
  };
  aiAnalysisJson: {
    headlineDiagnosis?: string;
    whyTheyOutrankUs?: Array<{
      dimension: string;
      competitorAdvantage: string;
      ourGap: string;
      severity: string;
      evidence: string;
    }>;
    weeklyActionTasks?: Array<{
      title: string;
      category: string;
      priority: string;
      impact: string;
      effort: string;
      targetUrl: string;
      targetKeyword: string;
      rationale: string;
    }>;
    nextWeekFocus?: string;
  };
  modelUsed: string;
  createdAt: string;
}

interface RadarData {
  strikingDistance: Array<{
    query: string;
    page: string;
    clicks: number;
    impressions: number;
    avgPosition: number;
    ctrPct: number;
    suggestedAction: string;
  }>;
  lowCtrOpportunities: Array<{
    query: string;
    page: string;
    clicks: number;
    impressions: number;
    avgPosition: number;
    ctrPct: number;
    suggestedAction: string;
  }>;
  rankDrops: Array<{
    query: string;
    currPosition: number;
    prevPosition: number;
    positionChange: number;
    currImpressions: number;
  }>;
  rankWins: Array<{
    query: string;
    currPosition: number;
    prevPosition: number;
    positionChange: number;
    currImpressions: number;
  }>;
  cannibalization: Array<{
    query: string;
    competingUrls: number;
    totalImpressions: number;
    totalClicks: number;
  }>;
  decliningPages: Array<{
    page: string;
    currentClicks: number;
    previousClicks: number;
    clicksChangePct: number | null;
  }>;
}

interface Props {
  user: { name: string; email: string; role: AppRole };
  organization: {
    id: string;
    name: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  project: { id: string; name: string; domain: string; normalizedDomain: string };
  competitors: Array<{ id: string; normalizedDomain: string; competitorDomain: string }>;
  initialTasks: SeoTaskRow[];
  initialBattlecards: BattlecardRow[];
}

const PRIORITY_BADGES: Record<string, string> = {
  critical: 'bg-[#FEF2F2] text-[#B91C1C]',
  high: 'bg-[#FFF4ED] text-[#C2410C]',
  medium: 'bg-[#EFF6FF] text-[#1D4ED8]',
  low: 'bg-[#F3F4F6] text-[#4B5563]',
};

const LABEL_MAP: Record<string, string> = {
  authority: 'Authority',
  content_depth: 'Content Depth',
  on_page_seo: 'On-Page SEO',
  on_page: 'On-Page',
  schema_geo: 'Schema & GEO',
  speed_cwv: 'Core Web Vitals',
  cwv: 'Core Web Vitals',
  links_internal: 'Internal Links',
  competitor_gap: 'Competitor Gap',
  backlinks: 'Backlinks',
  technical: 'Technical',
  content: 'Content',
  geo: 'GEO',
};

function formatLabel(raw: string): string {
  if (LABEL_MAP[raw]) return LABEL_MAP[raw];
  return raw
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function ActionPlanClient({
  user,
  organization,
  project,
  competitors,
  initialTasks,
  initialBattlecards,
}: Props) {
  const [tab, setTab] = useState<'sprint' | 'battlecard' | 'radar' | 'watchlist'>('sprint');
  const [tasks, setTasks] = useState<SeoTaskRow[]>(initialTasks);
  const [battlecards, setBattlecards] = useState<BattlecardRow[]>(initialBattlecards);
  const [selectedComp, setSelectedComp] = useState(
    competitors[0]?.competitorDomain ?? ''
  );
  const [runningBattlecard, setRunningBattlecard] = useState(false);
  const [radar, setRadar] = useState<RadarData | null>(null);
  const [loadingRadar, setLoadingRadar] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add Task Form
  const [showAddTask, setShowAddTask] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('on_page');
  const [newPriority, setNewPriority] = useState('high');
  const [newBucket, setNewBucket] = useState<'this_week' | 'next_week' | 'backlog'>('this_week');
  const [newUrl, setNewUrl] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [newAssignee, setNewAssignee] = useState('');
  const [newClientVisible, setNewClientVisible] = useState(true);

  useEffect(() => {
    if (tab !== 'radar' || radar) return;
    setLoadingRadar(true);
    fetch(`/api/agency/projects/${project.id}/opportunities`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Failed to load SEO Radar'))))
      .then((d: RadarData) => setRadar(d))
      .catch((e: Error) => setErrorMsg(e.message))
      .finally(() => setLoadingRadar(false));
  }, [tab, radar, project.id]);

  async function addTask(payload: Record<string, unknown>) {
    setErrorMsg(null);
    const res = await fetch(`/api/agency/projects/${project.id}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = (await res.json()) as { task?: SeoTaskRow; error?: string };
    if (!res.ok || !json.task) {
      setErrorMsg(json.error ?? 'Failed to add task');
      return;
    }
    setTasks((prev) => [json.task!, ...prev]);
    setMessage(`Added task: "${json.task.title}"`);
  }

  async function handleCreateTaskSubmit(e: React.FormEvent) {
    e.preventDefault();
    await addTask({
      title: newTitle,
      category: newCategory,
      priority: newPriority,
      weekBucket: newBucket,
      targetUrl: newUrl || null,
      targetKeyword: newKeyword || null,
      assigneeName: newAssignee || null,
      clientVisible: newClientVisible,
      source: 'manual',
    });
    setNewTitle('');
    setNewUrl('');
    setNewKeyword('');
    setNewAssignee('');
    setShowAddTask(false);
  }

  async function updateTask(id: string, patch: Record<string, unknown>) {
    setErrorMsg(null);
    const res = await fetch(`/api/agency/projects/${project.id}/tasks`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...patch }),
    });
    const json = (await res.json()) as { task?: SeoTaskRow; error?: string };
    if (!res.ok || !json.task) {
      setErrorMsg(json.error ?? 'Failed to update task');
      return;
    }
    setTasks((prev) => prev.map((t) => (t.id === id ? json.task! : t)));
  }

  async function deleteTask(id: string) {
    const res = await fetch(`/api/agency/projects/${project.id}/tasks`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      setTasks((prev) => prev.filter((t) => t.id !== id));
    }
  }

  async function runBattlecard() {
    if (!selectedComp) return;
    setRunningBattlecard(true);
    setErrorMsg(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/battlecard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ competitorDomain: selectedComp }),
      });
      const json = (await res.json()) as { battlecard?: BattlecardRow; error?: string };
      if (!res.ok || !json.battlecard) {
        setErrorMsg(json.error ?? 'Battlecard failed');
        return;
      }
      setBattlecards((prev) => [json.battlecard!, ...prev]);
      setMessage(`Deep battlecard completed vs ${json.battlecard.competitorDomain}`);
    } finally {
      setRunningBattlecard(false);
    }
  }

  const doneTasks = tasks.filter((t) => t.status === 'done');
  const thisWeekTasks = tasks.filter(
    (t) => t.status !== 'done' && t.status !== 'deferred' && t.weekBucket === 'this_week'
  );
  const nextWeekTasks = tasks.filter(
    (t) => t.status !== 'done' && t.status !== 'deferred' && t.weekBucket === 'next_week'
  );
  const activeCard = battlecards[0] ?? null;

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor={organization.primaryColor}
      user={user}
      activeOrgId={organization.id}
      defaultProjectId={project.id}
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href={`/agency/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 text-xs text-[#6B7280] hover:text-[#111827] mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to {project.name} Overview</span>
          </Link>
          <h1 className="text-xl font-semibold text-[#111827]">
            Weekly Action Plan &amp; Deep Competitor Battlecards
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Track this week&apos;s done work, plan next week&apos;s sprint (auto-syncs into Weekly Reports &amp; Team Lead Portal), and diagnose why competitors outrank {project.normalizedDomain}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/api/agency/projects/${project.id}/export?type=tasks`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E6E8EC] bg-white hover:bg-[#F9FAFB] text-xs font-medium text-[#374151]"
          >
            Export CSV
          </a>
          <button
            type="button"
            onClick={() => setShowAddTask(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E85D3F] text-white text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Weekly Task</span>
          </button>
        </div>
      </div>

      {message && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          {message}
        </div>
      )}
      {errorMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      {/* Tabs */}
      <div className="max-w-full overflow-x-auto mb-5">
        <div className="inline-flex bg-white border border-[#E6E8EC] rounded-xl p-1 text-xs font-medium whitespace-nowrap">
          <button
            type="button"
            onClick={() => setTab('sprint')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap ${
              tab === 'sprint' ? 'bg-[#111827] text-white' : 'text-[#6B7280]'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Weekly Sprint ({thisWeekTasks.length + nextWeekTasks.length + doneTasks.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('battlecard')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap ${
              tab === 'battlecard' ? 'bg-[#111827] text-white' : 'text-[#6B7280]'
            }`}
          >
            <Swords className="w-3.5 h-3.5" />
            <span>Competitor Analysis</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('radar')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap ${
              tab === 'radar' ? 'bg-[#111827] text-white' : 'text-[#6B7280]'
            }`}
          >
            <Radar className="w-3.5 h-3.5" />
            <span>SEO Radar</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('watchlist')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap ${
              tab === 'watchlist' ? 'bg-[#111827] text-white' : 'text-[#6B7280]'
            }`}
          >
            <span>Watchlist</span>
          </button>
        </div>
      </div>

      {tab === 'watchlist' && <CompetitorWatchlistPanel projectId={project.id} />}

      {/* TAB 1: WEEKLY SPRINT */}
      {tab === 'sprint' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[
            { label: 'This Week (In Progress / Todo)', rows: thisWeekTasks, empty: 'No open tasks scheduled for this week.' },
            { label: 'Planned Next Week', rows: nextWeekTasks, empty: 'Add upcoming priorities for next week’s Team Lead report.' },
            { label: 'Done This Week', rows: doneTasks, empty: 'Mark completed tasks Done to auto-populate Weekly Reports.' },
          ].map((col) => (
            <div key={col.label} className="bg-white border border-[#E6E8EC] rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-[#E6E8EC] pb-2">
                <h2 className="text-sm font-semibold text-[#111827]">{col.label}</h2>
                <span className="text-[11px] font-medium text-[#6B7280] tabular-nums">{col.rows.length}</span>
              </div>
              {col.rows.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#6B7280]">{col.empty}</p>
              ) : (
                <div className="space-y-2.5">
                  {col.rows.map((task) => (
                    <div key={task.id} className="p-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-[#111827] leading-snug">{task.title}</p>
                        <button
                          type="button"
                          onClick={() => deleteTask(task.id)}
                          className="text-[#9CA3AF] hover:text-[#B91C1C] cursor-pointer"
                          title="Delete task"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className={`px-2 py-0.5 rounded-full font-medium uppercase ${PRIORITY_BADGES[task.priority] ?? 'bg-[#F3F4F6] text-[#374151]'}`}>
                          {task.priority}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-white border border-[#E6E8EC] text-[#374151]">
                          {formatLabel(task.category)}
                        </span>
                        {task.assigneeName && (
                          <span className="text-[#6B7280]">Owner: {task.assigneeName}</span>
                        )}
                      </div>
                      {task.targetKeyword && (
                        <p className="text-[11px] text-[#4B5563]">Keyword: <span className="font-medium">{task.targetKeyword}</span></p>
                      )}
                      {task.targetUrl && (
                        <p className="text-[11px] text-[#6B7280] truncate">{task.targetUrl}</p>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E6E8EC]">
                        <select
                          value={task.status}
                          onChange={(e) => updateTask(task.id, { status: e.target.value })}
                          className="text-[11px] px-2 py-1 rounded-lg border border-[#E6E8EC] bg-white"
                        >
                          <option value="todo">Todo</option>
                          <option value="in_progress">In Progress</option>
                          <option value="done">Done</option>
                          <option value="deferred">Deferred</option>
                        </select>
                        <div className="flex items-center gap-1.5">
                          {task.status !== 'done' && (
                            <select
                              value={task.weekBucket}
                              onChange={(e) => updateTask(task.id, { weekBucket: e.target.value })}
                              className="text-[11px] px-2 py-1 rounded-lg border border-[#E6E8EC] bg-white"
                            >
                              <option value="this_week">This Week</option>
                              <option value="next_week">Next Week</option>
                              <option value="backlog">Backlog</option>
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() => updateTask(task.id, { clientVisible: !task.clientVisible })}
                            className="p-1 rounded-lg border border-[#E6E8EC] bg-white text-[#4B5563] cursor-pointer"
                            title={task.clientVisible ? 'Visible to Team Lead / Client' : 'Agency internal only'}
                          >
                            {task.clientVisible ? <Eye className="w-3.5 h-3.5 text-[#059669]" /> : <EyeOff className="w-3.5 h-3.5 text-[#9CA3AF]" />}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* TAB 2: DEEP COMPETITOR BATTLECARD */}
      {tab === 'battlecard' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">Deep Competitor Battlecard</h2>
              <p className="text-xs text-[#6B7280]">
                Compares live on-page structure, schema, OpenPageRank authority, mobile Core Web Vitals, and Search Console opportunities.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedComp}
                onChange={(e) => setSelectedComp(e.target.value)}
                className="px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-white"
              >
                {competitors.length === 0 && <option value="">No competitors added</option>}
                {competitors.map((c) => (
                  <option key={c.id} value={c.competitorDomain}>
                    {c.normalizedDomain}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={runningBattlecard || !selectedComp}
                onClick={runBattlecard}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E85D3F] text-white text-xs font-medium cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {runningBattlecard ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Swords className="w-3.5 h-3.5" />}
                <span>{runningBattlecard ? 'Analyzing...' : 'Run Battlecard'}</span>
              </button>
            </div>
          </div>

          {!activeCard ? (
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-10 text-center text-xs text-[#6B7280]">
              No battlecard generated yet. Select a competitor above and click <strong>Run Battlecard</strong>.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Side-by-side Scorecard */}
              <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h3 className="text-sm font-semibold text-[#111827]">
                    {project.normalizedDomain} vs {activeCard.competitorDomain}
                  </h3>
                  <span className="text-[11px] text-[#6B7280]">
                    Updated {new Date(activeCard.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <p className="text-xs text-[#374151] mb-4 p-3 rounded-xl bg-[#FFF4ED] border border-[#FED7AA]">
                  {activeCard.aiAnalysisJson.headlineDiagnosis}
                </p>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E6E8EC] text-left text-[#6B7280]">
                        <th className="py-2 pr-4">Signal</th>
                        <th className="py-2 pr-4">{project.normalizedDomain} (Us)</th>
                        <th className="py-2">{activeCard.competitorDomain} (Competitor)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F3F4F6]">
                      <tr>
                        <td className="py-2 pr-4 font-medium">OpenPageRank (0–10)</td>
                        <td className="py-2 pr-4">{activeCard.comparisonJson.authority?.client?.openPageRank ?? '—'}</td>
                        <td className="py-2">{activeCard.comparisonJson.authority?.competitor?.openPageRank ?? '—'}</td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-4 font-medium">Referring Domains (OPR)</td>
                        <td className="py-2 pr-4">{activeCard.comparisonJson.authority?.client?.referringDomains ?? '—'}</td>
                        <td className="py-2">{activeCard.comparisonJson.authority?.competitor?.referringDomains ?? '—'}</td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-4 font-medium">Mobile PageSpeed / LCP</td>
                        <td className="py-2 pr-4">
                          {activeCard.comparisonJson.cwvMobile?.client
                            ? `${activeCard.comparisonJson.cwvMobile.client.performanceScore}/100 (${activeCard.comparisonJson.cwvMobile.client.lcpMs ?? '—'}ms)`
                            : 'Scan on Site Health'}
                        </td>
                        <td className="py-2">
                          {activeCard.comparisonJson.cwvMobile?.competitor
                            ? `${activeCard.comparisonJson.cwvMobile.competitor.performanceScore}/100 (${activeCard.comparisonJson.cwvMobile.competitor.lcpMs ?? '—'}ms)`
                            : 'Scan on Site Health'}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-4 font-medium">Homepage Word Count</td>
                        <td className="py-2 pr-4">{String(activeCard.comparisonJson.onPage?.client?.wordCount ?? '—')}</td>
                        <td className="py-2">{String(activeCard.comparisonJson.onPage?.competitor?.wordCount ?? '—')}</td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-4 font-medium">Headings (H1 / H2 / H3)</td>
                        <td className="py-2 pr-4">
                          {`${activeCard.comparisonJson.onPage?.client?.h1Count ?? '—'} / ${activeCard.comparisonJson.onPage?.client?.h2Count ?? '—'} / ${activeCard.comparisonJson.onPage?.client?.h3Count ?? '—'}`}
                        </td>
                        <td className="py-2">
                          {`${activeCard.comparisonJson.onPage?.competitor?.h1Count ?? '—'} / ${activeCard.comparisonJson.onPage?.competitor?.h2Count ?? '—'} / ${activeCard.comparisonJson.onPage?.competitor?.h3Count ?? '—'}`}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-4 font-medium">JSON-LD Schema Types</td>
                        <td className="py-2 pr-4">
                          {Array.isArray(activeCard.comparisonJson.onPage?.client?.jsonLdTypes)
                            ? (activeCard.comparisonJson.onPage.client.jsonLdTypes as string[]).join(', ') || 'None'
                            : '—'}
                        </td>
                        <td className="py-2">
                          {Array.isArray(activeCard.comparisonJson.onPage?.competitor?.jsonLdTypes)
                            ? (activeCard.comparisonJson.onPage.competitor.jsonLdTypes as string[]).join(', ') || 'None'
                            : '—'}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-2 pr-4 font-medium">llms.txt (AI Readiness)</td>
                        <td className="py-2 pr-4">{String(activeCard.comparisonJson.onPage?.client?.hasLlmsTxt ?? '—')}</td>
                        <td className="py-2">{String(activeCard.comparisonJson.onPage?.competitor?.hasLlmsTxt ?? '—')}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Why They Outrank Us */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-[#111827]">Why They Outrank Us</h3>
                  {(activeCard.aiAnalysisJson.whyTheyOutrankUs ?? []).map((g, i) => (
                    <div key={i} className="p-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#111827] uppercase text-[10px]">{formatLabel(g.dimension)}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium uppercase ${PRIORITY_BADGES[g.severity] ?? ''}`}>{g.severity}</span>
                      </div>
                      <p className="text-[#111827]"><strong>Competitor edge:</strong> {g.competitorAdvantage}</p>
                      <p className="text-[#4B5563]"><strong>Our gap:</strong> {g.ourGap}</p>
                      <p className="text-[11px] text-[#6B7280]">Evidence: {g.evidence}</p>
                    </div>
                  ))}
                </div>

                {/* Recommended This-Week Action Tasks */}
                <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-[#111827]">Recommended Tasks for This Week</h3>
                  {(activeCard.aiAnalysisJson.weeklyActionTasks ?? []).map((t, i) => (
                    <div key={i} className="p-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold text-[#111827]">{t.title}</p>
                        <button
                          type="button"
                          onClick={() =>
                            addTask({
                              title: t.title,
                              description: t.rationale,
                              category: t.category,
                              priority: t.priority,
                              effort: t.effort,
                              source: 'battlecard',
                              targetUrl: t.targetUrl || null,
                              targetKeyword: t.targetKeyword || null,
                              competitorDomain: activeCard.competitorDomain,
                              weekBucket: 'this_week',
                              clientVisible: true,
                            })
                          }
                          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#111827] text-white text-[10px] font-medium cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add to Sprint</span>
                        </button>
                      </div>
                      <p className="text-[#4B5563] text-[11px]">{t.rationale}</p>
                    </div>
                  ))}
                  {activeCard.aiAnalysisJson.nextWeekFocus && (
                    <div className="p-3 rounded-xl bg-[#EFF6FF] text-[#1E40AF] text-xs">
                      <strong>Next Week Focus:</strong> {activeCard.aiAnalysisJson.nextWeekFocus}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SEO RADAR */}
      {tab === 'radar' && (
        <div className="space-y-4">
          {loadingRadar ? (
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-10 text-center text-xs text-[#6B7280] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading live SEO Radar opportunities...
            </div>
          ) : !radar ? null : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white border border-[#E6E8EC] rounded-2xl p-4 space-y-2.5">
                  <h3 className="text-sm font-semibold text-[#111827]">Striking-Distance Quick Wins (Pos #4–#25)</h3>
                  {radar.strikingDistance.length === 0 ? (
                    <p className="text-xs text-[#6B7280] py-4">No striking-distance queries detected yet.</p>
                  ) : (
                    radar.strikingDistance.map((item, idx) => (
                      <div key={idx} className="p-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#111827]">{item.query}</p>
                          <p className="text-[11px] text-[#6B7280] truncate">{item.page}</p>
                          <p className="text-[11px] text-[#374151] mt-1">
                            Pos <strong>#{item.avgPosition}</strong> · {item.impressions} impr · {item.clicks} {item.clicks === 1 ? 'click' : 'clicks'} · {item.ctrPct}% CTR
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            addTask({
                              title: `Push "${item.query}" into Top 3`,
                              description: item.suggestedAction,
                              category: 'on_page',
                              priority: 'high',
                              effort: 'low',
                              source: 'striking_distance',
                              targetUrl: item.page,
                              targetKeyword: item.query,
                              weekBucket: 'this_week',
                              clientVisible: true,
                            })
                          }
                          className="shrink-0 px-2.5 py-1 rounded-lg bg-[#E85D3F] text-white text-[10px] font-medium cursor-pointer"
                        >
                          + Task
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className="bg-white border border-[#E6E8EC] rounded-2xl p-4 space-y-2.5">
                  <h3 className="text-sm font-semibold text-[#111827]">Low-CTR Title/Meta Opportunities</h3>
                  {radar.lowCtrOpportunities.length === 0 ? (
                    <p className="text-xs text-[#6B7280] py-4">No low-CTR queries above threshold yet.</p>
                  ) : (
                    radar.lowCtrOpportunities.map((item, idx) => (
                      <div key={idx} className="p-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#111827]">{item.query}</p>
                          <p className="text-[11px] text-[#6B7280] truncate">{item.page}</p>
                          <p className="text-[11px] text-[#374151] mt-1">
                            Pos <strong>#{item.avgPosition}</strong> · {item.impressions} impr · <strong>{item.ctrPct}% CTR</strong>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            addTask({
                              title: `Improve title & meta CTR for "${item.query}"`,
                              description: item.suggestedAction,
                              category: 'on_page',
                              priority: 'medium',
                              effort: 'low',
                              source: 'low_ctr',
                              targetUrl: item.page,
                              targetKeyword: item.query,
                              weekBucket: 'this_week',
                              clientVisible: true,
                            })
                          }
                          className="shrink-0 px-2.5 py-1 rounded-lg bg-[#111827] text-white text-[10px] font-medium cursor-pointer"
                        >
                          + Task
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white border border-[#E6E8EC] rounded-2xl p-4 space-y-2.5">
                  <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
                    <TrendingDown className="w-4 h-4 text-[#B91C1C]" />
                    <span>7-Day Rank Drops</span>
                  </h3>
                  {radar.rankDrops.length === 0 ? (
                    <p className="text-xs text-[#6B7280] py-3">No significant rank drops in the past 7 days.</p>
                  ) : (
                    radar.rankDrops.map((m, i) => (
                      <div key={i} className="p-2.5 rounded-xl border border-[#FEE2E2] bg-[#FEF2F2] flex items-center justify-between text-xs">
                        <span><strong>{m.query}</strong> ({m.prevPosition} → {m.currPosition})</span>
                        <span className="font-semibold text-[#B91C1C]">{m.positionChange}</span>
                      </div>
                    ))
                  )}
                </div>
                <div className="bg-white border border-[#E6E8EC] rounded-2xl p-4 space-y-2.5">
                  <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
                    <TrendingUp className="w-4 h-4 text-[#059669]" />
                    <span>7-Day Rank Wins</span>
                  </h3>
                  {radar.rankWins.length === 0 ? (
                    <p className="text-xs text-[#6B7280] py-3">No significant rank jumps recorded yet.</p>
                  ) : (
                    radar.rankWins.map((m, i) => (
                      <div key={i} className="p-2.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] flex items-center justify-between text-xs">
                        <span><strong>{m.query}</strong> ({m.prevPosition} → {m.currPosition})</span>
                        <span className="font-semibold text-[#059669]">+{m.positionChange}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {(radar.cannibalization.length > 0 || radar.decliningPages.length > 0) && (
                <div className="bg-white border border-[#E6E8EC] rounded-2xl p-4 flex items-center gap-2 text-xs text-[#92400E]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Search insights flagged <strong>{radar.cannibalization.length}</strong> cannibalized {radar.cannibalization.length === 1 ? 'query' : 'queries'} and <strong>{radar.decliningPages.length}</strong> declining {radar.decliningPages.length === 1 ? 'page' : 'pages'}.
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Add Task Modal */}
      {showAddTask && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-md p-6">
            <h3 className="text-base font-semibold text-[#111827] mb-3">Add Weekly SEO Task</h3>
            <form onSubmit={handleCreateTaskSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-[#374151] mb-1">Task Title</label>
                <input required value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="e.g., Rewrite meta titles for Volvo truck filter pages" className="w-full px-3 py-2 border border-[#E6E8EC] rounded-xl" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <select value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="px-2 py-2 border border-[#E6E8EC] rounded-xl bg-white">
                  <option value="on_page">On-Page</option>
                  <option value="technical">Technical</option>
                  <option value="content">Content</option>
                  <option value="backlinks">Backlinks</option>
                  <option value="cwv">Core Web Vitals</option>
                  <option value="geo">AI / GEO</option>
                  <option value="competitor_gap">Competitor Gap</option>
                </select>
                <select value={newPriority} onChange={(e) => setNewPriority(e.target.value)} className="px-2 py-2 border border-[#E6E8EC] rounded-xl bg-white">
                  <option value="critical">Critical</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <select value={newBucket} onChange={(e) => setNewBucket(e.target.value as 'this_week' | 'next_week' | 'backlog')} className="px-2 py-2 border border-[#E6E8EC] rounded-xl bg-white">
                  <option value="this_week">This Week</option>
                  <option value="next_week">Next Week</option>
                  <option value="backlog">Backlog</option>
                </select>
              </div>
              <input value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="Target URL (optional)" className="w-full px-3 py-2 border border-[#E6E8EC] rounded-xl" />
              <div className="grid grid-cols-2 gap-2">
                <input value={newKeyword} onChange={(e) => setNewKeyword(e.target.value)} placeholder="Target keyword (optional)" className="px-3 py-2 border border-[#E6E8EC] rounded-xl" />
                <input value={newAssignee} onChange={(e) => setNewAssignee(e.target.value)} placeholder="Owner name (optional)" className="px-3 py-2 border border-[#E6E8EC] rounded-xl" />
              </div>
              <label className="flex items-center gap-2 text-[#374151]">
                <input type="checkbox" checked={newClientVisible} onChange={(e) => setNewClientVisible(e.target.checked)} />
                Show in Team Lead / Client Portal &amp; Weekly Reports
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAddTask(false)} className="px-4 py-2 rounded-xl border border-[#E6E8EC] cursor-pointer">Cancel</button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-[#E85D3F] text-white font-medium cursor-pointer">Save Task</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
