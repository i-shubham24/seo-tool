'use client';

import { useState } from 'react';
import {
  dismissTrackedTask,
  finishTrackedTask,
  startTrackedTask,
} from '@/lib/task-tracker';
import { Select } from '@/components/ui/Select';
import {
  ClipboardCheck,
  Code2,
  FileDown,
  GitBranch,
  Globe,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';

export interface SecurityChecklistItemRow {
  id: string;
  checklistScope: 'production_103' | 'architecture_resilience';
  itemKey: string;
  itemNumber: number | null;
  section: string;
  title: string;
  verificationMode: 'auto_live' | 'auto_repo' | 'manual_qa';
  status: 'pass' | 'fail' | 'warn' | 'pending' | 'not_applicable';
  autoSource: string | null;
  evidenceSummary: string | null;
  notes: string | null;
}

export interface SecurityRepoSummary {
  id: string;
  provider: string;
  repoRole: 'fullstack' | 'frontend' | 'backend' | 'infra';
  repoLabel: string | null;
  repoUrl: string;
  defaultBranch: string;
  isPrivate: boolean;
  tokenConfigured?: boolean;
  lastScannedAt: string | Date | null;
  lastError?: string | null;
}

const QA_SCENARIOS = [
  '#4 Edit checkout price on client request',
  '#5 Order -1 / fractional quantity validation',
  '#6 Fake payment redirect without webhook HMAC',
  '#7 Redeem single-use coupon 100 times concurrently',
  '#8 Inject role=admin during account signup',
  '#9 Brute-force 6-digit OTP login code without rate limit',
  '#10 AI prompt injection delimiter escape test',
  '#12 Upload non-image script payload on avatar endpoint',
] as const;

export function SecurityCodeAndReposTab({
  projectId,
  repoConnections,
  onUpdated,
}: {
  projectId: string;
  repoConnections: SecurityRepoSummary[];
  onUpdated: () => Promise<void>;
}) {
  const [repoUrl, setRepoUrl] = useState('');
  const [repoRole, setRepoRole] = useState<'fullstack' | 'frontend' | 'backend' | 'infra'>('frontend');
  const [repoLabel, setRepoLabel] = useState('');
  const [branch, setBranch] = useState('main');
  const [isPrivate, setIsPrivate] = useState(false);
  const [token, setToken] = useState('');
  const [savingRepo, setSavingRepo] = useState(false);
  const [queuingScan, setQueuingScan] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function saveRepo(e: React.FormEvent) {
    e.preventDefault();
    setSavingRepo(true);
    setStatusMsg(null);
    setErrMsg(null);
    try {
      const res = await fetch(`/api/security/projects/${projectId}/repo`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'github',
          repoRole,
          ...(repoLabel.trim() ? { repoLabel: repoLabel.trim() } : {}),
          repoUrl,
          defaultBranch: branch,
          isPrivate,
          ...(token.trim() ? { accessToken: token.trim() } : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Failed to save repository');
      setRepoUrl('');
      setRepoLabel('');
      setToken('');
      setStatusMsg('Repository connected cleanly (tokens AES-256-GCM encrypted). You can add separate Frontend & Backend repos.');
      await onUpdated();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingRepo(false);
    }
  }

  async function queueRepoScan() {
    const taskId = `repo-scan-${projectId}`;
    setQueuingScan(true);
    setStatusMsg(null);
    setErrMsg(null);
    startTrackedTask({
      id: taskId,
      suite: 'security',
      label: `Cloning & Auditing ${repoConnections.length} Repo(s)...`,
      detail: 'Running OSV.dev CVEs + static rules',
    });
    try {
      const res = await fetch(`/api/security/projects/${projectId}/audits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scanType: 'repo', mode: 'queued' }),
      });
      const data = (await res.json()) as { error?: string; runId?: string };
      if (!res.ok) throw new Error(data.error ?? 'Failed to queue scan');
      setStatusMsg(`Queued combined Git clone + OSV.dev + static audit across ${repoConnections.length} repo(s) (Run ${data.runId?.slice(0, 8)}).`);
      dismissTrackedTask(taskId);
      if (data.runId) {
        startTrackedTask({
          id: `sec-run-${data.runId}`,
          suite: 'security',
          label: `REPO Scan Running (${repoConnections.length} repos)`,
          detail: `Cloning & scanning ${repoConnections.length} repository(s)...`,
          href: `/security?project=${projectId}&view=findings`,
        });
      }
      await onUpdated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Queue failed';
      setErrMsg(msg);
      finishTrackedTask(taskId, 'failed', { label: 'Repo Audit Failed', detail: msg });
    } finally {
      setQueuingScan(false);
    }
  }

  async function disconnectRepo(repoId: string) {
    setSavingRepo(true);
    try {
      await fetch(`/api/security/projects/${projectId}/repo?repoId=${encodeURIComponent(repoId)}`, {
        method: 'DELETE',
      });
      setStatusMsg('Repository disconnected.');
      await onUpdated();
    } finally {
      setSavingRepo(false);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const taskId = `upload-scan-${projectId}`;
    setUploadingFiles(true);
    setStatusMsg(null);
    setErrMsg(null);
    startTrackedTask({
      id: taskId,
      suite: 'security',
      label: `Scanning ${fileList.length} Uploaded File(s)...`,
      detail: 'OSV.dev + static security analysis',
    });
    try {
      const inlineFiles: Array<{ path: string; content: string }> = [];
      for (const file of Array.from(fileList).slice(0, 25)) {
        if (file.size > 500 * 1024) continue;
        const text = await file.text();
        inlineFiles.push({
          path: (file as { webkitRelativePath?: string }).webkitRelativePath || file.name,
          content: text,
        });
      }
      if (inlineFiles.length === 0) {
        throw new Error('No readable text/lockfiles <= 500 KB selected.');
      }
      const res = await fetch(`/api/security/projects/${projectId}/audits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scanType: 'repo',
          mode: 'inline',
          inlineFiles,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        overallScore?: number;
      };
      if (!res.ok) throw new Error(data.error ?? 'Upload scan failed');
      setStatusMsg(
        `Scanned ${inlineFiles.length} uploaded file(s) with OSV.dev & static rules — Score: ${data.overallScore ?? '—'}/100. Switch to Findings tab to inspect.`
      );
      finishTrackedTask(taskId, 'completed', {
        label: `Upload Audit Complete (${data.overallScore ?? '—'}/100)`,
        detail: `${inlineFiles.length} file(s) scanned`,
        href: `/security?project=${projectId}&view=findings`,
      });
      await onUpdated();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload scan failed';
      setErrMsg(msg);
      finishTrackedTask(taskId, 'failed', { label: 'Upload Scan Failed', detail: msg });
    } finally {
      setUploadingFiles(false);
      e.target.value = '';
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <form
        onSubmit={saveRepo}
        className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[#D97757]" />
            Connected Repositories ({repoConnections.length})
          </h2>
          {repoConnections.length > 0 && (
            <button
              type="button"
              onClick={queueRepoScan}
              disabled={queuingScan}
              className="px-3.5 py-1.5 rounded-xl bg-white border border-[#F3D5CA] text-[#C26040] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {queuingScan ? 'Queuing...' : `Scan All (${repoConnections.length})`}
            </button>
          )}
        </div>

        {repoConnections.length > 0 && (
          <div className="space-y-2">
            {repoConnections.map((rc) => (
              <div
                key={rc.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA]">
                      {rc.repoRole}
                    </span>
                    <span className="font-semibold text-[#111827] truncate">
                      {rc.repoLabel || rc.repoUrl.replace(/^https?:\/\/[^/]+\//, '')}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#6B7280] font-mono truncate mt-0.5">
                    {rc.repoUrl} · {rc.defaultBranch}
                  </div>
                  {rc.lastError ? (
                    <div className="text-[11px] text-[#DC2626] mt-0.5 truncate">
                      Clone error: {rc.lastError}
                    </div>
                  ) : rc.lastScannedAt ? (
                    <div className="text-[11px] text-[#16A34A] mt-0.5">
                      Last scanned cleanly
                    </div>
                  ) : (
                    <div className="text-[11px] text-[#D97757] mt-0.5">
                      Not scanned yet — click Scan All
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Disconnect repository"
                  onClick={() => disconnectRepo(rc.id)}
                  disabled={savingRepo}
                  className="p-1.5 rounded-lg text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-3 text-xs pt-1 border-t border-[#F3F4F6]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-[#374151] mb-1">
                Repo Layer / Role
              </label>
              <Select
                ariaLabel="Repository role"
                value={repoRole}
                onChange={(val) =>
                  setRepoRole(val as 'fullstack' | 'frontend' | 'backend' | 'infra')
                }
                options={[
                  { value: 'frontend', label: 'Frontend Repo (Next/React/Vue)' },
                  { value: 'backend', label: 'Backend API Repo (Node/Python/Go)' },
                  { value: 'fullstack', label: 'Monorepo / Fullstack' },
                  { value: 'infra', label: 'Infra / Terraform / Helm' },
                ]}
                className="w-full"
                buttonClassName="h-10"
              />
            </div>
            <div>
              <label className="block font-semibold text-[#374151] mb-1">
                Label (optional)
              </label>
              <input
                type="text"
                value={repoLabel}
                onChange={(e) => setRepoLabel(e.target.value)}
                placeholder="e.g. storefront-web or core-api"
                className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[#374151] mb-1">
              HTTPS Repository URL
            </label>
            <input
              type="url"
              required
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/your-org/frontend-or-backend"
              className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-[#374151] mb-1">
                Branch
              </label>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] text-sm"
              />
            </div>
            <label className="flex items-center gap-2 pt-6 cursor-pointer text-xs font-medium text-[#374151]">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
              />
              Private repo (PAT)
            </label>
          </div>

          {isPrivate && (
            <div>
              <label className="block font-semibold text-[#374151] mb-1">
                Read-Only GitHub Token (stored AES-256-GCM encrypted)
              </label>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="github_pat_..."
                className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] text-sm"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="submit"
            disabled={savingRepo}
            className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {savingRepo ? 'Connecting...' : '+ Connect Repository'}
          </button>
        </div>
      </form>

      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Code2 className="w-4 h-4 text-[#D97757]" />
          Instant Upload Scan (Lockfiles, Routes & Migrations)
        </h2>
        <p className="text-xs text-[#6B7280]">
          Don&apos;t want to connect GitHub? Upload up to 25 files (<code className="font-mono">package.json</code>, <code className="font-mono">pnpm-lock.yaml</code>, <code className="font-mono">package-lock.json</code>, <code className="font-mono">requirements.txt</code>, SQL migrations, API routes) — scanned immediately with <code className="font-mono">OSV.dev</code> + static security rules and discarded from memory right away.
        </p>

        <label className="flex flex-col items-center justify-center p-6 rounded-xl border-2 border-dashed border-[#F3D5CA] bg-[#FDF2EE]/50 cursor-pointer hover:bg-[#FDF2EE]">
          <Upload className="w-6 h-6 text-[#D97757] mb-2" />
          <span className="text-xs font-semibold text-[#C26040]">
            {uploadingFiles ? 'Scanning uploaded files...' : 'Click to select files to scan'}
          </span>
          <input
            type="file"
            multiple
            disabled={uploadingFiles}
            onChange={handleFileUpload}
            className="hidden"
          />
        </label>

        {statusMsg && (
          <div className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
            {statusMsg}
          </div>
        )}
        {errMsg && (
          <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
            {errMsg}
          </div>
        )}
      </div>
    </div>
  );
}

export function SecurityChecklistTab({
  projectId,
  items,
  onUpdated,
}: {
  projectId: string;
  items: SecurityChecklistItemRow[];
  onUpdated: () => Promise<void>;
}) {
  const [scope, setScope] = useState<'production_103' | 'architecture_resilience'>(
    'production_103'
  );
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [qaScenario, setQaScenario] = useState<string>(QA_SCENARIOS[0]);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaResult, setQaResult] = useState<{
    scenarioTitle: string;
    expectedServerBehavior: string;
    playwrightTestCode: string;
  } | null>(null);

  const scoped = items.filter((i) => i.checklistScope === scope);
  const filtered = scoped.filter((i) =>
    statusFilter === 'all' ? true : i.status === statusFilter
  );

  async function updateStatus(
    item: SecurityChecklistItemRow,
    status: SecurityChecklistItemRow['status']
  ) {
    setSavingKey(item.itemKey);
    try {
      await fetch(`/api/security/projects/${projectId}/checklist`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checklistScope: item.checklistScope,
          itemKey: item.itemKey,
          status,
        }),
      });
      await onUpdated();
    } finally {
      setSavingKey(null);
    }
  }

  async function generateQaScript() {
    setQaLoading(true);
    try {
      const res = await fetch(
        `/api/security/projects/${projectId}/ai-remediate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'qa_test',
            scenarioName: qaScenario,
          }),
        }
      );
      const data = (await res.json()) as {
        output?: {
          scenarioTitle: string;
          expectedServerBehavior: string;
          playwrightTestCode: string;
        };
      };
      if (res.ok && data.output) setQaResult(data.output);
    } finally {
      setQaLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="seg-tabs">
            <button
              type="button"
              aria-selected={scope === 'production_103'}
              onClick={() => setScope('production_103')}
              className="seg-tab"
            >
              103 Pre-Launch Checklist ({items.filter((i) => i.checklistScope === 'production_103').length})
            </button>
            <button
              type="button"
              aria-selected={scope === 'architecture_resilience'}
              onClick={() => setScope('architecture_resilience')}
              className="seg-tab"
            >
              Architecture & Ops Matrix ({items.filter((i) => i.checklistScope === 'architecture_resilience').length})
            </button>
          </div>

          <Select
            ariaLabel="Filter checklist status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: `All Statuses (${scoped.length})` },
              { value: 'fail', label: `Failed (${scoped.filter((i) => i.status === 'fail').length})` },
              { value: 'warn', label: `Warnings (${scoped.filter((i) => i.status === 'warn').length})` },
              { value: 'pending', label: `Pending (${scoped.filter((i) => i.status === 'pending').length})` },
              { value: 'pass', label: `Passed (${scoped.filter((i) => i.status === 'pass').length})` },
            ]}
            className="min-w-[175px]"
            buttonClassName="font-semibold"
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <th className="py-2.5 px-3">#</th>
                <th className="py-2.5 px-3">Section & Check</th>
                <th className="py-2.5 px-3">Mode</th>
                <th className="py-2.5 px-3">Evidence</th>
                <th className="py-2.5 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6]">
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td className="py-2.5 px-3 font-mono text-[#6B7280] whitespace-nowrap">
                    {item.itemNumber ?? '—'}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-[#111827]">{item.title}</div>
                    <div className="text-[11px] text-[#6B7280]">{item.section}</div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F3F4F6] text-[#4B5563]">
                      {item.verificationMode}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-[#4B5563] max-w-xs">
                    {item.evidenceSummary ?? '—'}
                  </td>
                  <td className="py-2.5 px-3">
                    <Select
                      size="sm"
                      ariaLabel={`Checklist status for ${item.title}`}
                      value={item.status}
                      disabled={savingKey === item.itemKey}
                      onChange={(val) =>
                        updateStatus(
                          item,
                          val as SecurityChecklistItemRow['status']
                        )
                      }
                      options={[
                        { value: 'pending', label: 'Pending' },
                        { value: 'pass', label: 'Pass' },
                        { value: 'warn', label: 'Warn' },
                        { value: 'fail', label: 'Fail' },
                        { value: 'not_applicable', label: 'N/A' },
                      ]}
                      className="min-w-[115px]"
                      buttonClassName="rounded-lg font-semibold"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Business-Logic Staging QA Generator */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-[#D97757]" />
          Staging Business-Logic QA Generator (Gemini-Only)
        </h2>
        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            ariaLabel="Select business logic QA scenario"
            value={qaScenario}
            onChange={setQaScenario}
            options={QA_SCENARIOS.map((s) => ({ value: s, label: s }))}
            className="flex-1 min-w-[260px]"
            buttonClassName="h-10 font-medium"
          />
          <button
            type="button"
            disabled={qaLoading}
            onClick={generateQaScript}
            className="btn-accent inline-flex items-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {qaLoading ? 'Generating...' : 'Generate Staging QA Script'}
          </button>
        </div>
        {qaResult && (
          <div className="p-4 rounded-xl bg-[#FDF2EE] border border-[#F3D5CA] space-y-2 text-xs">
            <div className="font-bold text-[#C26040]">{qaResult.scenarioTitle}</div>
            <p className="text-[#374151]">{qaResult.expectedServerBehavior}</p>
            <pre className="p-3 rounded-lg bg-[#111827] text-[#F9FAFB] font-mono overflow-x-auto whitespace-pre-wrap">
              {qaResult.playwrightTestCode}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

export function SecurityReportsTab({
  projectId,
  latestRunId,
  latestPublication,
  onUpdated,
}: {
  projectId: string;
  latestRunId: string | null;
  latestPublication: {
    overallScore: number;
    grade: string;
    publishedAt: string | Date;
    publishedToClient: boolean;
  } | null;
  onUpdated: () => Promise<void>;
}) {
  const [publishing, setPublishing] = useState(false);
  const [summaryText, setSummaryText] = useState('');

  async function publishGrade() {
    setPublishing(true);
    try {
      await fetch(`/api/security/projects/${projectId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(latestRunId ? { runId: latestRunId } : {}),
          publishedToClient: true,
          ...(summaryText.trim() ? { executiveSummary: summaryText.trim() } : {}),
        }),
      });
      await onUpdated();
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <FileDown className="w-4 h-4 text-[#D97757]" />
          Security Hardening Playbook (.docx)
        </h2>
        <p className="text-xs text-[#6B7280]">
          Downloads a Claude-orange formatted Word document containing prioritized CWE/OWASP findings, masked evidence, Gemini code patches, 103-point gaps, and a machine-readable JSON appendix for coding agents.
        </p>
        <a
          href={`/api/security/projects/${projectId}/export-docx`}
          className="btn-accent pressable inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold"
        >
          <FileDown className="w-4 h-4" />
          Download Security Playbook (.docx)
        </a>
      </div>

      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Globe className="w-4 h-4 text-[#D97757]" />
          Sanitized Summary Snapshot
        </h2>
        <p className="text-xs text-[#6B7280]">
          Publishes only high-level security grade & passed checklist counts (never file paths, leak snippets, or raw findings).
        </p>
        <input
          type="text"
          value={summaryText}
          onChange={(e) => setSummaryText(e.target.value)}
          placeholder="Optional executive summary note..."
          className="w-full h-10 px-3 rounded-xl border border-[#E6E8EC] text-xs"
        />
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!latestRunId || publishing}
            onClick={publishGrade}
            className="px-4 py-2 rounded-xl bg-white border border-[#F3D5CA] text-[#C26040] text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {publishing ? 'Publishing...' : 'Save Sanitized Summary'}
          </button>
          {latestPublication && (
            <span className="text-xs text-[#16A34A] font-medium">
              Saved Grade {latestPublication.grade} ({latestPublication.overallScore}/100)
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
