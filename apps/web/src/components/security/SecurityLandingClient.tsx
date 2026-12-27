'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { finishTrackedTask, startTrackedTask } from '@/lib/task-tracker';
import {
  ArrowLeftRight,
  FileDown,
  Play,
  ShieldAlert,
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
  activeView: 'overview' | 'findings' | 'code' | 'checklist' | 'reports';
  geminiStatus: SecurityGeminiConfigSummary;
  workspace: SecurityWorkspaceSnapshot | null;
}

const VIEW_TABS: Array<{
  id: 'overview' | 'findings' | 'code' | 'checklist' | 'reports';
  label: string;
}> = [
  { id: 'overview', label: 'Overview' },
  { id: 'findings', label: 'Findings (14 Attacks + 20 Checks)' },
  { id: 'code', label: 'Code & Deps' },
  { id: 'checklist', label: '103 Checklist & Architecture' },
  { id: 'reports', label: 'Reports' },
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
  const [searchQuery, setSearchQuery] = useState('');
  const [scanningLive, setScanningLive] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null,
    [projects, selectedProjectId]
  );

  const serverRunningRuns = useMemo(
    () =>
      (workspace?.runs ?? [])
        .filter((r) => r.status === 'queued' || r.status === 'running')
        .map((r) => ({
          id: `sec-run-${r.id}`,
          label: `Security ${r.scanType.toUpperCase()} scan (${r.status})`,
          detail: selectedProject?.normalizedDomain,
          href: selectedProject
            ? `/security?project=${selectedProject.id}&view=findings`
            : undefined,
        })),
    [selectedProject, workspace?.runs]
  );

  // Refresh gently while any server worker run is queued/running
  useEffect(() => {
    if (serverRunningRuns.length === 0) return;
    const timer = setInterval(() => {
      router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [router, serverRunningRuns.length]);

  function navigateView(
    view: 'overview' | 'findings' | 'code' | 'checklist' | 'reports',
    projectId?: string | null
  ) {
    const params = new URLSearchParams();
    const pid = projectId ?? selectedProject?.id ?? null;
    if (pid) params.set('project', pid);
    if (view !== 'overview') params.set('view', view);
    const qs = params.toString();
    router.push(qs ? `/security?${qs}` : '/security');
  }

  async function refreshWorkspace() {
    router.refresh();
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
      finishTrackedTask(taskId, 'completed', {
        label: `Live Scan Complete (${data.overallScore ?? '—'}/100)`,
        detail: `${selectedProject.normalizedDomain} — click to inspect findings`,
        href: `/security?project=${selectedProject.id}&view=findings`,
      });
      router.refresh();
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

  const prodStats = workspace?.checklistStats.production103;
  const archStats = workspace?.checklistStats.architectureResilience;
  const latestRun = workspace?.latestRun ?? null;
  const openCount = (workspace?.latestIssues ?? []).filter(
    (i) => i.status === 'open'
  ).length;
  const critHighCount = (workspace?.latestIssues ?? []).filter(
    (i) => i.status === 'open' && (i.severity === 'critical' || i.severity === 'high')
  ).length;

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
                  disabled={scanningLive}
                  onClick={runLiveScan}
                  className="btn-accent pressable inline-flex items-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  <Play className="w-3.5 h-3.5" />
                  {scanningLive ? 'Scanning Live URL...' : 'Run Live Scan ($0)'}
                </button>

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
                ? `${prodStats.fail} fail · ${prodStats.warn} warn · ${prodStats.pending} pending`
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
            runs={workspace?.runs ?? []}
            geminiStatus={geminiStatus}
          />
        ) : activeView === 'findings' ? (
          <SecurityFindingsTab
            projectId={selectedProject.id}
            runId={latestRun?.id ?? null}
            issues={workspace?.latestIssues ?? []}
            onUpdated={refreshWorkspace}
          />
        ) : activeView === 'code' ? (
          <SecurityCodeAndReposTab
            projectId={selectedProject.id}
            repoConnections={workspace?.repoConnections ?? []}
            onUpdated={refreshWorkspace}
          />
        ) : activeView === 'checklist' ? (
          <SecurityChecklistTab
            projectId={selectedProject.id}
            items={workspace?.checklistItems ?? []}
            onUpdated={refreshWorkspace}
          />
        ) : (
          <SecurityReportsTab
            projectId={selectedProject.id}
            latestRunId={latestRun?.id ?? null}
            latestPublication={workspace?.latestPublication ?? null}
            onUpdated={refreshWorkspace}
          />
        )}
      </div>
    </AppShell>
  );
}
