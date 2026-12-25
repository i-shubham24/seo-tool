'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Gauge,
  Info,
  Loader2,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ProjectHeader } from '@/components/shell/ProjectHeader';
import { AuditFixList } from './AuditFixList';
import { AppShell } from '@/components/shell/AppShell';
import { Select } from '@/components/ui/Select';
import {
  CwvAndBotLogsPanel,
  type BotLogAnalysisItem,
  type BulkCwvSnapshotItem,
} from '@/components/projects/CwvAndBotLogsPanel';
import { SiteHealthAiPanels } from '@/components/projects/SiteHealthAiPanels';
import { FreeSeoToolkitPanel } from '@/components/projects/FreeSeoToolkitPanel';
import { MoreFreeToolsPanel } from '@/components/projects/MoreFreeToolsPanel';
import { PageInspectorPanel } from '@/components/projects/PageInspectorPanel';
import { PublishToClientButton } from '@/components/projects/PublishToClientButton';
import { IndexationAndDriftPanel } from '@/components/projects/IndexationAndDriftPanel';
import { AutomationAndSitemapPanel } from '@/components/projects/AutomationAndSitemapPanel';
import type {
  SiteHealthIssuesResponse,
  SiteHealthSummaryResponse,
} from '@/lib/site-health';
import type { AppRole } from '@seo/db/schema';

interface SiteHealthClientProps {
  mode: 'agency' | 'portal';
  user: { name: string; email: string; role: AppRole };
  organization: {
    id: string;
    name: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  initialSummary: SiteHealthSummaryResponse;
  initialIssues: SiteHealthIssuesResponse;
  initialCwvSnapshots?: BulkCwvSnapshotItem[];
  initialLogAnalyses?: BotLogAnalysisItem[];
  /** Portal only: the publication includes a Page check batch (spec 14). */
  hasPublishedPageCheck?: boolean;
}

function formatMs(val: number | null): string {
  if (val === null || val === undefined) return '—';
  if (val >= 1000) return `${(val / 1000).toFixed(2)}s`;
  return `${Math.round(val)}ms`;
}

function getThresholdTone(
  metric: 'lcp' | 'inp' | 'cls',
  value: number | null
): 'good' | 'needs-improvement' | 'poor' | 'neutral' {
  if (value === null || value === undefined) return 'neutral';
  if (metric === 'lcp') {
    if (value <= 2500) return 'good';
    if (value <= 4000) return 'needs-improvement';
    return 'poor';
  }
  if (metric === 'inp') {
    if (value <= 200) return 'good';
    if (value <= 500) return 'needs-improvement';
    return 'poor';
  }
  if (value <= 0.1) return 'good';
  if (value <= 0.25) return 'needs-improvement';
  return 'poor';
}

const TONE_CLASSES = {
  good: 'bg-[#ECFDF5] text-[#059669]',
  'needs-improvement': 'bg-[#FFF4ED] text-[#C2410C]',
  poor: 'bg-[#FEF2F2] text-[#B91C1C]',
  neutral: 'bg-[#F3F4F6] text-[#6B7280]',
};

type HealthView = 'audit' | 'inspector' | 'performance' | 'indexing' | 'tools';
const HEALTH_VIEWS: HealthView[] = ['audit', 'inspector', 'performance', 'indexing', 'tools'];

export function SiteHealthClient({
  mode,
  user,
  organization,
  initialSummary,
  initialIssues,
  initialCwvSnapshots = [],
  initialLogAnalyses = [],
  hasPublishedPageCheck = false,
}: SiteHealthClientProps) {
  const accent =
    mode === 'portal' ? organization.primaryColor || '#4361EE' : '#4361EE';
  // Agency screens read live results; the client portal reads the published copy (spec 14).
  const apiBase = `/api/${mode === 'agency' ? 'agency' : 'portal'}/projects/${initialSummary.project.id}`;

  const [view, setView] = useState<HealthView>('audit');
  useEffect(() => {
    try {
      const v = new URLSearchParams(window.location.search).get('view') as HealthView | null;
      if (
        v &&
        HEALTH_VIEWS.includes(v) &&
        (mode === 'agency' || v === 'audit' || v === 'performance' || (v === 'inspector' && hasPublishedPageCheck))
      ) {
        setView(v);
      }
    } catch {
      // ignore
    }
  }, [mode, hasPublishedPageCheck]);
  const [summary, setSummary] = useState<SiteHealthSummaryResponse>(initialSummary);
  const [issuesData, setIssuesData] = useState<SiteHealthIssuesResponse>(initialIssues);
  const [loadingIssues, setLoadingIssues] = useState(false);
  const [expandedIssueId, setExpandedIssueId] = useState<string | null>(null);

  // Filters
  const [severity, setSeverity] = useState<string>('');
  const [category, setCategory] = useState<string>('');
  const [diffStatus, setDiffStatus] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  // Agency Audit Modal / Controls
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [auditLevel, setAuditLevel] = useState<'surface' | 'full'>('surface');
  const [maxPages, setMaxPages] = useState<number>(100);
  const [disableDiscoveryProbes, setDisableDiscoveryProbes] = useState(false);
  const [triggering, setTriggering] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const isRunning =
    summary.latestRunStatus?.status === 'queued' ||
    summary.latestRunStatus?.status === 'running';

  // Poll every 5s while queued/running; stop once terminal
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(
          `${apiBase}/health`
        );
        if (res.ok) {
          const nextSummary: SiteHealthSummaryResponse = await res.json();
          setSummary(nextSummary);
          if (
            nextSummary.latestRunStatus?.status === 'completed' ||
            nextSummary.latestRunStatus?.status === 'failed'
          ) {
            clearInterval(timer);
            setPage(1);
          }
        }
      } catch {
        // Ignore transient poll failure
      }
    }, 5_000);
    return () => clearInterval(timer);
  }, [isRunning, summary.project.id]);

  // Fetch filtered issues whenever filters or completed baseline run changes
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function fetchIssues() {
      setLoadingIssues(true);
      try {
        const params = new URLSearchParams();
        if (summary.latestCompletedRun?.id) {
          params.set('auditRunId', summary.latestCompletedRun.id);
        }
        if (severity) params.set('severity', severity);
        if (category) params.set('category', category);
        if (diffStatus) params.set('diffStatus', diffStatus);
        if (searchQuery.trim()) params.set('q', searchQuery.trim());
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));

        const res = await fetch(
          `${apiBase}/health/issues?${params.toString()}`,
          { signal: controller.signal }
        );
        if (res.ok && active) {
          const data: SiteHealthIssuesResponse = await res.json();
          setIssuesData(data);
        }
      } catch {
        // Ignore abort
      } finally {
        if (active) setLoadingIssues(false);
      }
    }

    void fetchIssues();
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    summary.project.id,
    summary.latestCompletedRun?.id,
    severity,
    category,
    diffStatus,
    searchQuery,
    page,
  ]);

  async function handleRunAudit(e: React.FormEvent) {
    e.preventDefault();
    setTriggering(true);
    setActionMsg(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${summary.project.id}/audits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            level: auditLevel,
            maxPages,
            disableDiscoveryProbes,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setActionMsg(data.error ?? 'Failed to start technical audit');
      } else {
        setShowAuditModal(false);
        setActionMsg('Site audit queued on crawl-worker.');
        const refreshRes = await fetch(
          `${apiBase}/health`
        );
        if (refreshRes.ok) {
          setSummary(await refreshRes.json());
        }
      }
    } catch {
      setActionMsg('Unable to reach audit queue API.');
    } finally {
      setTriggering(false);
    }
  }

  const chartData = useMemo(() => {
    return [...summary.history]
      .reverse()
      .map((run, idx) => ({
        label: run.completedAt
          ? run.completedAt.slice(5, 10)
          : `Run ${idx + 1}`,
        healthScore: run.healthScore ?? 0,
        geoScore: run.geoScore ?? null,
      }));
  }, [summary.history]);

  const latest = summary.latestCompletedRun;
  const primaryCwv = summary.cwvSnapshot?.primary ?? null;
  const cwvPages = summary.cwvSnapshot?.pages ?? [];
  const totalPages = Math.max(1, Math.ceil(issuesData.total / pageSize));
  const healthViews: Array<{ key: HealthView; label: string }> =
    mode === 'agency'
      ? [
          { key: 'audit', label: 'Audit' },
          { key: 'inspector', label: 'Page check' },
          { key: 'performance', label: 'Performance' },
          { key: 'indexing', label: 'Indexing & monitoring' },
          { key: 'tools', label: 'Tools' },
        ]
      : [
          { key: 'audit', label: 'Audit' },
          ...(hasPublishedPageCheck ? [{ key: 'inspector' as const, label: 'Page check' }] : []),
          { key: 'performance', label: 'Performance' },
        ];

  function selectView(next: HealthView) {
    setView(next);
    try {
      const url = new URL(window.location.href);
      if (next === 'audit') url.searchParams.delete('view');
      else url.searchParams.set('view', next);
      window.history.replaceState(null, '', url.toString());
    } catch {
      // URL sync is a convenience only
    }
  }

  const basePath =
    mode === 'agency'
      ? `/agency/projects/${summary.project.id}`
      : `/portal/projects/${summary.project.id}`;

  return (
    <AppShell
      mode={mode}
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor={accent}
      user={user}
      activeOrgId={organization.id}
      searchQuery={searchQuery}
      onSearchChange={(val) => {
        setSearchQuery(val);
        setPage(1);
      }}
    >
      {/* Header & Project Sub-Navigation */}
      <ProjectHeader
        mode={mode}
        projectId={summary.project.id}
        projectName={summary.project.name}
        domain={summary.project.domain}
        title="Site Health"
        description="Technical audit results, Core Web Vitals, crawler activity and indexation."
        actions={
          mode === 'agency' ? (
            <div className="flex items-center gap-2">
            <PublishToClientButton projectId={summary.project.id} />
            <button
              type="button"
              disabled={isRunning}
              onClick={() => setShowAuditModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-white cursor-pointer disabled:opacity-60 whitespace-nowrap"
              style={{ backgroundColor: accent }}
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isRunning ? 'Audit running…' : 'Run audit'}</span>
            </button>
            </div>
          ) : undefined
        }
      />

      {/* Status & Failed-Run Banners */}
      {isRunning && (
        <div className="mb-4 px-4 py-3 rounded-xl bg-white border border-[#E6E8EC] flex items-center gap-2.5 text-xs text-[#374151]">
          <Loader2 className="w-4 h-4 animate-spin" style={{ color: accent }} />
          <span>
            Technical crawl is currently{' '}
            <strong>{summary.latestRunStatus?.status}</strong>. Polling for
            updates every 5 seconds...
          </span>
        </div>
      )}

      {summary.latestRunStatus?.status === 'failed' && (
        <div className="mb-4 px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex items-start gap-2.5 text-xs text-[#991B1B]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Latest crawl attempt failed</div>
            <div className="mt-0.5">
              {summary.latestRunStatus.errorMessage ??
                'The crawl did not complete. Showing the last completed baseline below.'}
            </div>
          </div>
        </div>
      )}

      {actionMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-white border border-[#E6E8EC] text-xs text-[#374151]">
          {actionMsg}
        </div>
      )}

      {/* Section views: keeps one page from stacking every tool at once */}
      <div className="mb-5 flex max-w-full overflow-x-auto no-scrollbar">
        <div
          role="tablist"
          aria-label="Site health views"
          className="seg-wrap inline-flex bg-white border border-[#E6E8EC] rounded-xl p-1 text-xs font-medium whitespace-nowrap"
        >
          {healthViews.map((v) => (
            <button
              key={v.key}
              type="button"
              role="tab"
              aria-selected={view === v.key}
              onClick={() => selectView(v.key)}
              className={`px-3.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
                view === v.key ? 'bg-[#111827] text-white' : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {view === 'audit' && (
        <>
      {/* KPI & Regression Diff Strip */}
      <div className="stat-strip bg-white border border-[#E6E8EC] rounded-2xl px-5 py-4 mb-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Health Score
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">
              {latest?.healthScore ?? '—'}
            </span>
            <span className="text-[11px] text-[#6B7280]">/ 100</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            GEO Readiness
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">
              {latest?.geoScore ?? '—'}
            </span>
            <span className="text-[11px] text-[#6B7280]">/ 100</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            llms.txt Manifest
          </div>
          <div className="mt-1">
            {latest?.hasLlmsTxt === true ? (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669] font-medium">
                Found
              </span>
            ) : latest?.hasLlmsTxt === false ? (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FFF4ED] text-[#C2410C] font-medium">
                Missing
              </span>
            ) : (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#6B7280]">
                Unknown
              </span>
            )}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Pages Crawled
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">
              {latest?.pagesCrawled ?? 0}
            </span>
            <span className="text-[11px] text-[#6B7280]">
              {latest?.orphanPagesCount ?? 0} orphan
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Active Issues
          </div>
          <div className="mt-1 flex items-center gap-1.5 tabular-nums text-[11px]">
            <span className="px-1.5 py-0.5 rounded-full bg-[#FEF2F2] text-[#B91C1C]">
              {latest?.criticalCount ?? 0} crit
            </span>
            <span className="px-1.5 py-0.5 rounded-full bg-[#FFF4ED] text-[#C2410C]">
              {latest?.warningCount ?? 0} warn
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Crawl Diff
          </div>
          <div className="mt-1 flex items-center gap-1.5 tabular-nums text-[11px]">
            <span className="px-1.5 py-0.5 rounded-full bg-[#FFF4ED] text-[#C2410C]">
              +{latest?.newIssuesCount ?? 0} new
            </span>
            <span className="px-1.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
              -{latest?.fixedIssuesCount ?? 0} fixed
            </span>
          </div>
        </div>
      </div>

      {/* Main 2-Column Bento Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left/Center (~70%) */}
        <div className="xl:col-span-8 space-y-5">
          {/* Health & GEO Trend Chart (Recharts) */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#111827]">
                Health score trend
              </h2>
              <div className="flex items-center gap-4 text-xs">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: accent }}
                  />
                  Health Score
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#A5B4FC]" />
                  GEO Score
                </span>
              </div>
            </div>

            {chartData.length === 0 ? (
              <div className="h-48 flex items-center justify-center text-xs text-[#6B7280] bg-[#FAFAFB] rounded-xl border border-dashed border-[#E6E8EC]">
                No completed technical audits yet.
              </div>
            ) : (
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid stroke="#F3F4F6" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#6B7280' }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fontSize: 11, fill: '#6B7280' }}
                    />
                    <Tooltip />
                    <Line
                      type="monotone"
                      dataKey="healthScore"
                      name="Health Score"
                      stroke={accent}
                      strokeWidth={2.25}
                      dot={{ r: 4 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="geoScore"
                      name="GEO Score"
                      stroke="#A5B4FC"
                      strokeWidth={2}
                      dot={{ r: 3.5 }}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <AuditFixList
            projectId={summary.project.id}
            mode={mode}
            canExport={user.role !== 'client_viewer'}
            refreshKey={summary.latestRunStatus?.status === 'completed' ? String(latest?.healthScore ?? '') + String(summary.latestRunStatus?.status) : summary.latestRunStatus?.status}
          />

          {/* Filterable Issues Table */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E6E8EC]">
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">
                  Issues ({issuesData.total})
                </h2>
                <p className="text-xs text-[#6B7280]">
                  Filter findings by severity, category, or crawl-to-crawl diff status
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  ariaLabel="Filter by severity"
                  value={severity}
                  onChange={(v) => {
                    setSeverity(v);
                    setPage(1);
                  }}
                  options={[
                    { value: '', label: 'All Severities' },
                    { value: 'critical', label: 'Critical' },
                    { value: 'warning', label: 'Warning' },
                    { value: 'info', label: 'Info' },
                  ]}
                  size="sm"
                  className="w-36"
                />

                <Select
                  ariaLabel="Filter by category"
                  value={category}
                  onChange={(v) => {
                    setCategory(v);
                    setPage(1);
                  }}
                  options={[
                    { value: '', label: 'All Categories' },
                    ...issuesData.categories.map((cat) => ({ value: cat, label: cat })),
                  ]}
                  size="sm"
                  className="w-36"
                />

                <Select
                  ariaLabel="Filter by diff status"
                  value={diffStatus}
                  onChange={(v) => {
                    setDiffStatus(v);
                    setPage(1);
                  }}
                  options={[
                    { value: '', label: 'All Diff States' },
                    { value: 'new', label: 'New' },
                    { value: 'persisting', label: 'Persisting' },
                    { value: 'fixed', label: 'Fixed' },
                  ]}
                  size="sm"
                  className="w-36"
                />

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Filter URL or rule..."
                    className="pl-7 pr-2.5 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
                  />
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {loadingIssues ? (
                <div className="py-8 text-center text-xs text-[#6B7280]">
                  Loading audit findings...
                </div>
              ) : issuesData.issues.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#6B7280]">
                  No issues match the current filters.
                </div>
              ) : (
                issuesData.issues.map((issue) => {
                  const isOpen = expandedIssueId === issue.id;
                  return (
                    <div
                      key={issue.id}
                      className={`rounded-xl border transition-colors ${
                        isOpen
                          ? 'border-[#4361EE]/50 bg-[#FFFDFC]'
                          : 'border-[#E6E8EC] bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIssueId(isOpen ? null : issue.id)
                        }
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isOpen ? (
                            <ChevronDown
                              className="w-4 h-4 shrink-0"
                              style={{ color: accent }}
                            />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                          )}
                          {issue.severity === 'critical' ? (
                            <ShieldAlert className="w-4 h-4 text-[#B91C1C] shrink-0" />
                          ) : issue.severity === 'warning' ? (
                            <AlertTriangle className="w-4 h-4 text-[#C2410C] shrink-0" />
                          ) : (
                            <Info className="w-4 h-4 text-[#4361EE] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#111827] truncate">
                              {issue.title}
                            </div>
                            <div className="text-[11px] text-[#6B7280] truncate">
                              {issue.url}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                          <span className="px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151]">
                            {issue.category}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full ${
                              issue.diffStatus === 'fixed'
                                ? 'bg-[#ECFDF5] text-[#059669]'
                                : issue.diffStatus === 'new'
                                  ? 'bg-[#FFF4ED] text-[#C2410C]'
                                  : 'bg-[#F3F4F6] text-[#4B5563]'
                            }`}
                          >
                            {issue.diffStatus}
                          </span>
                        </div>
                      </button>

                      {isOpen && (
                        <div className="px-4 pb-3 pt-2 border-t border-[#F3F4F6] text-xs space-y-2">
                          <div className="text-[11px] text-[#6B7280] font-mono">
                            ruleId: {issue.ruleId}
                          </div>
                          {issue.description && (
                            <p className="text-[#374151]">{issue.description}</p>
                          )}
                          {issue.recommendation && (
                            <div className="p-2.5 rounded-lg bg-[#F9FAFB] border border-[#E6E8EC] text-[#111827]">
                              <span className="font-semibold">Fix: </span>
                              {issue.recommendation}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {issuesData.total > pageSize && (
              <div className="mt-4 pt-3 border-t border-[#F3F4F6] flex items-center justify-between text-xs tabular-nums">
                <span className="text-[#6B7280]">
                  Page {page} of {totalPages}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-lg border border-[#E6E8EC] disabled:opacity-50 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1 rounded-lg border border-[#E6E8EC] disabled:opacity-50 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Rail (~30%): Category Breakdown & Mobile CWV Cards */}
        <div className="xl:col-span-4 space-y-5">
          {/* Category Breakdown */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <ShieldCheck className="w-4 h-4" style={{ color: accent }} />
              <h2 className="text-sm font-semibold text-[#111827]">
                Category Scores
              </h2>
            </div>

            {Object.keys(summary.categoryScores).length === 0 ? (
              <p className="text-xs text-[#6B7280]">
                Category scores will appear after the first completed crawl.
              </p>
            ) : (
              <div className="space-y-2.5">
                {Object.entries(summary.categoryScores).map(([cat, score]) => (
                  <div key={cat} className="space-y-1">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="capitalize text-[#374151]">{cat}</span>
                      <span className="font-semibold">{score} / 100</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[#F3F4F6] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, Math.max(0, score))}%`,
                          backgroundColor: accent,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Mobile Core Web Vitals Card */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-[#4361EE]" />
                <h2 className="text-sm font-semibold text-[#111827]">
                  Mobile Core Web Vitals
                </h2>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
                PageSpeed
              </span>
            </div>

            {summary.cwvSnapshot?.partialError && (
              <div className="mb-3 px-3 py-2 rounded-xl bg-[#FFF4ED] text-[#C2410C] text-[11px]">
                {summary.cwvSnapshot.partialError}
              </div>
            )}

            {!primaryCwv ? (
              <p className="text-xs text-[#6B7280]">
                Mobile CWV metrics not yet captured.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5 text-xs tabular-nums">
                  <div className="mini-tile p-2.5 rounded-xl bg-[#F9FAFB]">
                    <div className="text-[11px] text-[#6B7280]">Performance</div>
                    <div className="text-base font-semibold mt-0.5">
                      {primaryCwv.performanceScore} / 100
                    </div>
                  </div>
                  <div className="mini-tile p-2.5 rounded-xl bg-[#F9FAFB]">
                    <div className="text-[11px] text-[#6B7280]">LCP</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="text-base font-semibold">
                        {formatMs(primaryCwv.lcpMs)}
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                          TONE_CLASSES[getThresholdTone('lcp', primaryCwv.lcpMs)]
                        }`}
                      >
                        {getThresholdTone('lcp', primaryCwv.lcpMs) === 'good'
                          ? 'Good'
                          : 'Check'}
                      </span>
                    </div>
                  </div>
                  <div className="mini-tile p-2.5 rounded-xl bg-[#F9FAFB]">
                    <div className="text-[11px] text-[#6B7280]">INP</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="text-base font-semibold">
                        {formatMs(primaryCwv.inpMs)}
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                          TONE_CLASSES[getThresholdTone('inp', primaryCwv.inpMs)]
                        }`}
                      >
                        {getThresholdTone('inp', primaryCwv.inpMs) === 'good'
                          ? 'Good'
                          : 'Check'}
                      </span>
                    </div>
                  </div>
                  <div className="mini-tile p-2.5 rounded-xl bg-[#F9FAFB]">
                    <div className="text-[11px] text-[#6B7280]">CLS</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="text-base font-semibold">
                        {primaryCwv.cls !== null ? primaryCwv.cls.toFixed(2) : '—'}
                      </span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                          TONE_CLASSES[getThresholdTone('cls', primaryCwv.cls)]
                        }`}
                      >
                        {getThresholdTone('cls', primaryCwv.cls) === 'good'
                          ? 'Good'
                          : 'Check'}
                      </span>
                    </div>
                  </div>
                  <div className="mini-tile p-2.5 rounded-xl bg-[#F9FAFB]">
                    <div className="text-[11px] text-[#6B7280]">FCP</div>
                    <div className="text-sm font-semibold mt-0.5">
                      {formatMs(primaryCwv.fcpMs)}
                    </div>
                  </div>
                  <div className="mini-tile p-2.5 rounded-xl bg-[#F9FAFB]">
                    <div className="text-[11px] text-[#6B7280]">TTFB</div>
                    <div className="text-sm font-semibold mt-0.5">
                      {formatMs(primaryCwv.ttfbMs)}
                    </div>
                  </div>
                </div>

                {cwvPages.length > 0 && (
                  <div className="pt-3 border-t border-[#F3F4F6]">
                    <div className="text-[11px] font-semibold text-[#6B7280] mb-2">
                      Top Landing Pages (Mobile)
                    </div>
                    <div className="space-y-1.5 text-[11px] tabular-nums">
                      {cwvPages.map((pg) => (
                        <div
                          key={pg.url}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className="truncate text-[#374151] max-w-[175px]">
                            {pg.url}
                          </span>
                          <span className="font-medium text-[#111827] shrink-0">
                            {pg.performanceScore} · {formatMs(pg.lcpMs)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Agency-Only Fix prioritizer & GEO Citability Audit */}
      {mode === 'agency' && (
        <SiteHealthAiPanels
          projectId={summary.project.id}
          hasCompletedAudit={Boolean(latest)}
        />
      )}

        </>
      )}

      {view === 'performance' && (
        <CwvAndBotLogsPanel
          mode={mode}
          projectId={summary.project.id}
          initialCwvSnapshots={initialCwvSnapshots}
          initialLogAnalyses={initialLogAnalyses}
        />
      )}

      {view === 'inspector' && (mode === 'agency' || hasPublishedPageCheck) && (
        <PageInspectorPanel projectId={summary.project.id} mode={mode} />
      )}

      {mode === 'agency' && view === 'indexing' && (
        <>
          <IndexationAndDriftPanel
            projectId={summary.project.id}
            defaultDomain={summary.project.normalizedDomain}
          />
          <AutomationAndSitemapPanel
            projectId={summary.project.id}
            defaultDomain={summary.project.normalizedDomain}
          />
        </>
      )}

      {mode === 'agency' && view === 'tools' && (
        <>
          <FreeSeoToolkitPanel
            projectId={summary.project.id}
            defaultDomain={summary.project.normalizedDomain}
            projectName={summary.project.name}
          />
          <MoreFreeToolsPanel
            projectId={summary.project.id}
            defaultDomain={summary.project.normalizedDomain}
          />
        </>
      )}

      {/* Agency-Only Modal: Run Technical Audit */}
      {mode === 'agency' && showAuditModal && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-md p-6">
            <h3 className="text-base font-semibold mb-1">
              Run site audit
            </h3>
            <p className="text-xs text-[#6B7280] mb-4">
              Runs full technical &amp; GEO site crawl on{' '}
              <span className="font-medium text-[#111827]">
                {summary.project.normalizedDomain}
              </span>
              .
            </p>
            <form onSubmit={handleRunAudit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Crawl Depth Mode
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAuditLevel('surface');
                      setMaxPages(100);
                    }}
                    className={`px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer ${
                      auditLevel === 'surface'
                        ? 'border-[#4361EE] bg-[#FFF4ED] text-[#C2410C]'
                        : 'border-[#E6E8EC] text-[#374151]'
                    }`}
                  >
                    Surface (100 pages)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuditLevel('full');
                      setMaxPages(500);
                    }}
                    className={`px-3 py-2 rounded-xl border text-xs font-medium cursor-pointer ${
                      auditLevel === 'full'
                        ? 'border-[#4361EE] bg-[#FFF4ED] text-[#C2410C]'
                        : 'border-[#E6E8EC] text-[#374151]'
                    }`}
                  >
                    Full (up to 500)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Max Pages Cap
                </label>
                <input
                  type="number"
                  min={10}
                  max={auditLevel === 'surface' && user.role !== 'agency_super_admin' ? 100 : 500}
                  value={maxPages}
                  onChange={(e) => setMaxPages(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-[#374151] cursor-pointer">
                <input
                  type="checkbox"
                  checked={disableDiscoveryProbes}
                  onChange={(e) => setDisableDiscoveryProbes(e.target.checked)}
                />
                <span>
                  Disable discovery probes (recommended for WAF-protected sites)
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAuditModal(false)}
                  className="px-4 py-2 text-xs font-medium rounded-xl border border-[#E6E8EC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={triggering}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-[#4361EE] text-white cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{triggering ? 'Queueing...' : 'Start Audit'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
