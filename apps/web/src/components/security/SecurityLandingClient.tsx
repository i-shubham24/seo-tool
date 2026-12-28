'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { finishTrackedTask, startTrackedTask } from '@/lib/task-tracker';
import {
  ArrowLeftRight,
  FileDown,
  Loader2,
  Play,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { Select } from '@/components/ui/Select';
import {
  SecurityFindingsTab,
  SecurityOverviewTab,
  type SecurityIssueRow,
  type SecurityRunRow,
} from '@/components/security/SecurityOverviewAndFindings';
import {
  SecurityChecklistTab,
  SecurityCodeAndReposTab,
  SecurityReportsTab,
  type SecurityChecklistItemRow,
  type SecurityRepoSummary,
} from '@/components/security/SecurityCodeAndChecklist';
import { SecurityEvolveTab } from '@/components/security/SecurityEvolveTab';
import type { AppRole } from '@seo/db/schema';

export interface SecurityProjectOption {
  id: string;
  name: string;
  domain: string;
  normalizedDomain: string;
  isActive: boolean;
}

export interface SecurityGeminiConfigSummary {
  geminiConfigured: boolean;
  dedicatedSecurityKeysCount: number;
  totalGeminiPoolCount: number;
}

export interface SecurityWorkspaceSnapshot {
  runs: SecurityRunRow[];
  latestRun: SecurityRunRow | null;
  latestIssues: SecurityIssueRow[];
  checklistItems: SecurityChecklistItemRow[];
  checklistStats: {
    production103: {
      total: number;
      pass: number;
      fail: number;
      warn: number;
      pending: number;
      notApplicable: number;
    };
    architectureResilience: {
      total: number;
      pass: number;
      fail: number;
      warn: number;
      pending: number;
      notApplicable: number;
    };
  };
  repoConnections: SecurityRepoSummary[];
  latestPublication: {
    overallScore: number;
    grade: string;
    publishedAt: string | Date;
    publishedToClient: boolean;
  } | null;
}

interface SecurityLandingClientProps {
  user: {
    name: string;
    email: string;
    role: AppRole;
  };
  activeOrg: {
    id: string;
    name: string;
    slug: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  organizations: Array<{ id: string; name: string; slug: string }>;
  projects: SecurityProjectOption[];
  selectedProjectId: string | null;
  activeView: 'overview' | 'findings' | 'code' | 'checklist' | 'reports' | 'evolve';
  geminiStatus: SecurityGeminiConfigSummary;
  workspace: SecurityWorkspaceSnapshot | null;
}

const VIEW_TABS: Array<{
  id: 'overview' | 'findings' | 'code' | 'checklist' | 'reports' | 'evolve';
  label: string;
}> = [
  { id: 'overview', label: 'Overview' },
  { id: 'findings', label: 'Findings (14 Attacks + 20 Checks)' },
  { id: 'code', label: 'Code & Deps' },
  { id: 'checklist', label: '103 Checklist & Architecture' },
  { id: 'reports', label: 'Reports' },
  { id: 'evolve', label: 'Self-Improve Evolve' },
];

export function SecurityLandingClient({
  user,
  activeOrg,
  organizations,
  projects,
  selectedProjectId,
  activeView,
  geminiStatus,
  workspace,
}: SecurityLandingClientProps) {
  const router = useRouter();
  const [liveWorkspace, setLiveWorkspace] =
    useState<SecurityWorkspaceSnapshot | null>(workspace);
  const [searchQuery, setSearchQuery] = useState('');
  const [scanningLive, setScanningLive] = useState(false);
  const [scanningFull, setScanningFull] = useState(false);
  const [inlinePct, setInlinePct] = useState(0);
  const [scanError, setScanError] = useState<string | null>(null);
  const [forcePollUntil, setForcePollUntil] = useState(0);
  const prevRunningCountRef = useRef(0);

  useEffect(() => {
    setLiveWorkspace(workspace);
  }, [workspace]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null,
    [projects, selectedProjectId]
  );

  const activeRuns = useMemo(
    () =>
      (liveWorkspace?.runs ?? []).filter(
        (r) => r.status === 'queued' || r.status === 'running'
      ),
    [liveWorkspace?.runs]
  );

  const serverRunningRuns = useMemo(
    () =>
      activeRuns.map((r) => {
        const s = (r.summaryJson ?? {}) as {
          progressPct?: number;
          progressStage?: string;
        };
        return {
          id: `sec-run-${r.id}`,
          label: `Security ${r.scanType.toUpperCase()} scan (${
            typeof s.progressPct === 'number' ? `${s.progressPct}%` : r.status
          })`,
          detail: s.progressStage ?? selectedProject?.normalizedDomain,
          href: selectedProject
            ? `/security?project=${selectedProject.id}&view=findings`
            : undefined,
        };
      }),
    [activeRuns, selectedProject]
  );

  const refreshWorkspace = useCallback(async () => {
    if (!selectedProject) return;
    try {
      const res = await fetch(
        `/api/security/projects/${selectedProject.id}/audits`,
        { cache: 'no-store' }
      );
      if (res.ok) {
        const data = (await res.json()) as SecurityWorkspaceSnapshot;
        setLiveWorkspace(data);
      }
    } catch {
      // fall through cleanly
    }
    router.refresh();
  }, [router, selectedProject]);

  // Fast 1.5s background polling while any run is queued/running — updates scores,
  // pending counts, findings, and checklist live without reloading the browser tab.
  useEffect(() => {
    if (!selectedProject) return;
    const shouldPoll =
      activeRuns.length > 0 || Date.now() < forcePollUntil;
    if (!shouldPoll) {
      if (prevRunningCountRef.current > 0) {
        prevRunningCountRef.current = 0;
        void refreshWorkspace();
      }
      return;
    }
    prevRunningCountRef.current = activeRuns.length;
    const timer = setInterval(() => {
      void refreshWorkspace();
    }, 1500);
    return () => clearInterval(timer);
  }, [activeRuns.length, forcePollUntil, refreshWorkspace, selectedProject]);

  // Smooth stage indicator when an inline live scan is executing synchronously
  useEffect(() => {
    if (!scanningLive) {
      setInlinePct(0);
      return;
    }
    setInlinePct(18);
    const t1 = setTimeout(() => setInlinePct(48), 900);
    const t2 = setTimeout(() => setInlinePct(76), 2400);
    const t3 = setTimeout(() => setInlinePct(90), 4500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [scanningLive]);

  function navigateView(
    view: 'overview' | 'findings' | 'code' | 'checklist' | 'reports' | 'evolve',
    projectId?: string | null
  ) {
    const params = new URLSearchParams();
    const pid = projectId ?? selectedProject?.id ?? null;
    if (pid) params.set('project', pid);
    if (view !== 'overview') params.set('view', view);
    const qs = params.toString();
    router.push(qs ? `/security?${qs}` : '/security');
  }

  async function runLiveScan() {
    if (!selectedProject) return;
    const taskId = `live-scan-${selectedProject.id}`;
    setScanningLive(true);
    setScanError(null);
    startTrackedTask({
      id: taskId,
      suite: 'security',
      label: `Live Security Scan: ${selectedProject.normalizedDomain}`,
      detail: 'Checking headers, TLS, DNS, CORS, .env & JS leaks...',
    });
    try {
      const res = await fetch(
        `/api/security/projects/${selectedProject.id}/audits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scanType: 'live', mode: 'inline' }),
        }
      );
      const data = (await res.json()) as { error?: string; overallScore?: number };
      if (!res.ok) throw new Error(data.error ?? 'Security live scan failed');
      setInlinePct(100);
      finishTrackedTask(taskId, 'completed', {
        label: `Live Scan Complete (${data.overallScore ?? '—'}/100)`,
        detail: `${selectedProject.normalizedDomain} — updated live`,
        href: `/security?project=${selectedProject.id}&view=findings`,
      });
      await refreshWorkspace();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Scan failed';
      setScanError(msg);
      finishTrackedTask(taskId, 'failed', {
        label: 'Live Security Scan failed',
        detail: msg,
      });
    } finally {
      setScanningLive(false);
    }
  }

  async function runFullCombinedAudit() {
    if (!selectedProject) return;
    setScanningFull(true);
    setScanError(null);
    try {
      const res = await fetch(
        `/api/security/projects/${selectedProject.id}/audits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scanType: 'full', mode: 'queued' }),
        }
      );
      const data = (await res.json()) as { error?: string; runId?: string };
      if (!res.ok) throw new Error(data.error ?? 'Failed to start full audit');
      if (data.runId) {
        startTrackedTask({
          id: `sec-run-${data.runId}`,
          suite: 'security',
          label: `Full Security Audit (${selectedProject.normalizedDomain})`,
          detail: 'Running Live checks + cloning connected repos...',
          href: `/security?project=${selectedProject.id}&view=findings`,
        });
      }
      setForcePollUntil(Date.now() + 30_000);
      await refreshWorkspace();
    } catch (e) {
      setScanError(e instanceof Error ? e.message : 'Full audit failed');
    } finally {
      setScanningFull(false);
    }
  }

  const prodStats = liveWorkspace?.checklistStats.production103;
  const archStats = liveWorkspace?.checklistStats.architectureResilience;
  const latestRun = liveWorkspace?.latestRun ?? null;
  const checklistItems = liveWorkspace?.checklistItems ?? [];
  const autoPendingProd = checklistItems.filter(
    (i) =>
      i.checklistScope === 'production_103' &&
      i.verificationMode !== 'manual_qa' &&
      i.status === 'pending'
  ).length;
  const manualPendingProd = checklistItems.filter(
    (i) =>
      i.checklistScope === 'production_103' &&
      i.verificationMode === 'manual_qa' &&
      i.status === 'pending'
  ).length;
  const openCount = (liveWorkspace?.latestIssues ?? []).filter(
    (i) => i.status === 'open'
  ).length;
  const critHighCount = (liveWorkspace?.latestIssues ?? []).filter(
    (i) => i.status === 'open' && (i.severity === 'critical' || i.severity === 'high')
  ).length;

  const activeWorkerRun = activeRuns[0] ?? null;
  const workerSummary = (activeWorkerRun?.summaryJson ?? {}) as {
    progressPct?: number;
    progressStage?: string;
  };
  const showProgressBar = scanningLive || scanningFull || activeWorkerRun !== null;
  const activePct = scanningLive
    ? inlinePct
    : typeof workerSummary.progressPct === 'number'
    ? workerSummary.progressPct
    : activeWorkerRun?.status === 'running'
    ? 30
    : 10;
  const activeStage = scanningLive
    ? inlinePct >= 75
      ? 'Analyzing JS bundles, source maps & external intel...'
      : inlinePct >= 45
      ? 'Inspecting TLS certificate, DNS SPF/DMARC & CORS...'
      : `Scanning live HTTP headers & exposures on ${selectedProject?.normalizedDomain ?? 'target'}...`
    : workerSummary.progressStage ??
      (activeWorkerRun
        ? `Executing ${activeWorkerRun.scanType.toUpperCase()} security audit in background worker...`
        : 'Queuing full security audit...');

  return (
    <AppShell
      mode="agency"
      suite="security"
      activeSecurityView={activeView}
      securityProjectId={selectedProject?.id ?? null}
      brandName={activeOrg.name}
      logoUrl={activeOrg.whiteLabelLogoUrl}
      primaryColor="#D97757"
      user={user}
      organizations={organizations}
      activeOrgId={activeOrg.id}
      defaultProjectId={selectedProject?.id}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      activeBackgroundTasks={serverRunningRuns}
    >
      <div className="space-y-6">
        {/* Hero Header */}
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA] mb-2">
              <ShieldAlert className="w-3.5 h-3.5" />
              Super Admin Exclusive · Defensive Audit Mode
            </div>
            <h1 className="text-2xl font-bold text-[#111827] tracking-tight">
              Security & Hardening Suite
            </h1>
            <p className="text-sm text-[#6B7280] mt-1">
              Pre-launch audits, vulnerability & leak detection, codebase CVEs, and the 103-point engineering checklist — powered strictly by Google Gemini.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {projects.length > 0 && (
              <Select
                ariaLabel="Select project to audit"
                value={selectedProject?.id ?? ''}
                onChange={(val) => navigateView(activeView, val)}
                options={projects.map((p) => ({
                  value: p.id,
                  label: p.name,
                  hint: p.normalizedDomain,
                }))}
                className="min-w-[230px]"
                buttonClassName="h-10 px-3.5 text-sm font-medium"
              />
            )}

            {selectedProject && (
              <>
                <button
                  type="button"
                  disabled={scanningLive || scanningFull}
                  onClick={runLiveScan}
                  className="btn-accent pressable inline-flex items-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Play className="w-3.5 h-3.5" />
                  {scanningLive ? 'Scanning Live URL...' : 'Run Live Scan ($0)'}
                </button>

                {(liveWorkspace?.repoConnections?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    disabled={scanningFull || scanningLive || activeWorkerRun !== null}
                    onClick={runFullCombinedAudit}
                    className="pressable inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-white border border-[#F3D5CA] text-xs font-semibold text-[#C26040] hover:bg-[#FDF2EE] cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {scanningFull || activeWorkerRun
                      ? 'Audit Running...'
                      : `Run Full Audit (Live + ${liveWorkspace?.repoConnections.length ?? 0} Repos)`}
                  </button>
                )}

                <a
                  href={`/api/security/projects/${selectedProject.id}/export-docx`}
                  className="pressable inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-white border border-[#F3D5CA] text-xs font-semibold text-[#C26040] hover:bg-[#FDF2EE]"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Playbook .docx
                </a>
              </>
            )}

            <Link
              href={
                selectedProject
                  ? `/agency/projects/${selectedProject.id}`
                  : '/agency'
              }
              className="pressable inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-semibold text-[#374151] hover:bg-[#F9FAFB]"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-[#D97757]" />
              <span>SEO Suite</span>
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded bg-[#F3F4F6] text-[#6B7280]">
                Ctrl+Shift+S
              </kbd>
            </Link>
          </div>
        </div>

        {scanError && (
          <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
            {scanError}
          </div>
        )}

        {showProgressBar && (
          <div className="bg-white border border-[#F3D5CA] rounded-2xl p-4 space-y-2.5 shadow-sm">
            <div className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#111827] min-w-0">
                <Loader2 className="w-4 h-4 text-[#D97757] animate-spin shrink-0" />
                <span className="truncate">{activeStage}</span>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA] shrink-0">
                {activePct}%
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#E6E8EC] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#D97757] transition-all duration-500 ease-out"
                style={{ width: `${Math.max(8, Math.min(100, activePct))}%` }}
              />
            </div>
            <div className="text-[11px] text-[#6B7280]">
              Dashboard scores, 103 checklist counts, and findings update automatically as each stage finishes — no page refresh needed.
            </div>
          </div>
        )}

        {/* 4 Summary KPI Tiles */}
        <div className="stat-strip grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
          <div className="tile">
            <div className="font-medium">Security Score</div>
            <div className="text-xl mt-1 tabular-nums">
              {latestRun?.overallScore !== null && latestRun?.overallScore !== undefined
                ? `${latestRun.overallScore}/100 (${latestRun.grade ?? '—'})`
                : 'Not Scanned'}
            </div>
            <div className="text-xs text-[#6B7280] mt-0.5">
              {openCount} open ({critHighCount} critical/high)
            </div>
          </div>

          <div className="tile">
            <div className="font-medium">103-Point Pre-Launch</div>
            <div className="text-xl mt-1 tabular-nums">
              {prodStats ? `${prodStats.pass} / ${prodStats.total}` : '0 / 103'}
            </div>
            <div className="text-xs text-[#6B7280] mt-0.5">
              {prodStats
                ? `${prodStats.fail} fail · ${prodStats.warn} warn · ${autoPendingProd} auto pending · ${manualPendingProd} manual ops`
                : 'Auto-populated on scan'}
            </div>
          </div>

          <div className="tile">
            <div className="font-medium">Architecture & Ops</div>
            <div className="text-xl mt-1 tabular-nums">
              {archStats ? `${archStats.pass} / ${archStats.total}` : '0 / 24'}
            </div>
            <div className="text-xs text-[#6B7280] mt-0.5">
              Infra, DB locking, tracing, staging QA
            </div>
          </div>

          <div className="tile">
            <div className="font-medium">AI Cost Guardrail</div>
            <div className="text-xl mt-1 flex items-center gap-2">
              <span>Gemini Only</span>
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[#FDF2EE] text-[#C26040]">
                $0 Claude
              </span>
            </div>
            <div className="text-xs text-[#6B7280] mt-0.5">
              {geminiStatus.geminiConfigured
                ? `${geminiStatus.totalGeminiPoolCount} Gemini key(s) ready`
                : 'Add SECURITY_GEMINI_API_KEYS in .env'}
            </div>
          </div>
        </div>

        {/* Segmented Workspace Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="seg-tabs" role="tablist" aria-label="Security suite views">
            {VIEW_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeView === tab.id}
                onClick={() => navigateView(tab.id)}
                className="seg-tab"
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {!selectedProject ? (
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-6 text-sm text-[#6B7280]">
            No projects exist in {activeOrg.name} yet. Create a project in the SEO Suite first (`Ctrl+Shift+S`).
          </div>
        ) : activeView === 'overview' ? (
          <SecurityOverviewTab
            latestRun={latestRun}
            runs={liveWorkspace?.runs ?? []}
            geminiStatus={geminiStatus}
          />
        ) : activeView === 'findings' ? (
          <SecurityFindingsTab
            projectId={selectedProject.id}
            runId={latestRun?.id ?? null}
            issues={liveWorkspace?.latestIssues ?? []}
            onUpdated={refreshWorkspace}
          />
        ) : activeView === 'code' ? (
          <SecurityCodeAndReposTab
            projectId={selectedProject.id}
            repoConnections={liveWorkspace?.repoConnections ?? []}
            onUpdated={refreshWorkspace}
          />
        ) : activeView === 'checklist' ? (
          <SecurityChecklistTab
            projectId={selectedProject.id}
            items={liveWorkspace?.checklistItems ?? []}
            onUpdated={refreshWorkspace}
          />
        ) : activeView === 'evolve' ? (
          <SecurityEvolveTab projectId={selectedProject.id} />
        ) : (
          <SecurityReportsTab
            projectId={selectedProject.id}
            latestRunId={latestRun?.id ?? null}
            latestPublication={liveWorkspace?.latestPublication ?? null}
            onUpdated={refreshWorkspace}
          />
        )}
      </div>
    </AppShell>
  );
}
