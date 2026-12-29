'use client';

import { useState } from 'react';
import { stableDateTime } from '@/lib/stable-format';
import { finishTrackedTask, startTrackedTask } from '@/lib/task-tracker';
import { Select } from '@/components/ui/Select';
import {
  CheckCircle2,
  Globe,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

export interface SecurityRunRow {
  id: string;
  scanType: string;
  status: string;
  overallScore: number | null;
  grade: string | null;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  infoCount: number;
  categoryScoresJson: Record<string, number>;
  summaryJson: Record<string, unknown>;
  errorMessage: string | null;
  createdAt: string | Date;
  completedAt: string | Date | null;
}

export interface SecurityIssueRow {
  id: string;
  runId: string;
  category: string;
  ruleId: string;
  cweId: string | null;
  owaspRef: string | null;
  checklistItemKeys: string[];
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  status: 'open' | 'accepted_risk' | 'false_positive' | 'fixed';
  diffStatus: string;
  urlOrFile: string;
  lineNumber: number | null;
  title: string;
  description: string | null;
  evidenceMasked: string | null;
  recommendation: string | null;
  aiFixJson: unknown;
}

const SEVERITY_BADGE: Record<string, string> = {
  critical: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
  high: 'bg-[#FFF4ED] text-[#C2410C] border-[#FED7AA]',
  medium: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  low: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#DBEAFE]',
  info: 'bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]',
};

export function SecurityOverviewTab({
  latestRun,
  runs,
  geminiStatus,
}: {
  latestRun: SecurityRunRow | null;
  runs: SecurityRunRow[];
  geminiStatus: {
    geminiConfigured: boolean;
    dedicatedSecurityKeysCount: number;
    totalGeminiPoolCount: number;
  };
}) {
  const catScores = (latestRun?.categoryScoresJson ?? {}) as Record<string, number>;
  const liveSummary = (latestRun?.summaryJson?.live ?? null) as
    | {
        tls?: {
          protocol?: string | null;
          alpnProtocol?: string | null;
          issuer?: string | null;
          daysUntilExpiry?: number | null;
        };
        dns?: {
          spfPolicy?: string;
          dmarcPolicy?: string;
          caaPresent?: boolean;
        };
        externalIntel?: {
          observatoryGrade?: string | null;
          crtshSubdomains?: string[];
        };
        recommendedCsp?: {
          policyHeader?: string;
          nginxHeaderLine?: string;
          expressHelmetSnippet?: string;
          cloudflareWorkerSnippet?: string;
          detectedExternalOrigins?: {
            scripts?: string[];
            styles?: string[];
            images?: string[];
            connect?: string[];
            frames?: string[];
          };
          notes?: string[];
        } | null;
        latencyMs?: number;
        healthEndpointOk?: boolean | null;
      }
    | null;

  const categoryBars = [
    { label: 'Headers & Cookies', val: catScores.headersCookies },
    { label: 'TLS & DNS Hygiene', val: catScores.tlsDns },
    { label: 'Exposures & CORS', val: catScores.exposureCors },
    { label: 'JS & Secrets', val: catScores.jsSecrets },
    { label: 'External Intel', val: catScores.externalIntel },
    { label: 'Code Injection & SSRF', val: catScores.injectionSsrf },
    { label: 'Code Auth & RBAC', val: catScores.authRbac },
    { label: 'Dependencies (CVEs)', val: catScores.dependencies },
  ].filter((c) => typeof c.val === 'number');

  const isCombined = Boolean(
    latestRun?.summaryJson?.combinedLiveRunId &&
      latestRun?.summaryJson?.combinedRepoRunId
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <div className="lg:col-span-2 space-y-5">
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#D97757]" />
              Security Posture Breakdown
            </h2>
            {latestRun?.grade && (
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA]">
                {isCombined ? 'Combined ' : ''}Grade {latestRun.grade} · {latestRun.overallScore}/100
              </span>
            )}
          </div>

          {categoryBars.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {categoryBars.map((bar) => (
                <div
                  key={bar.label}
                  className="p-3.5 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-[#111827]">
                    <span>{bar.label}</span>
                    <span className="tabular-nums">{bar.val}/100</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#E6E8EC] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.max(0, Math.min(100, bar.val ?? 0))}%`,
                        backgroundColor:
                          (bar.val ?? 0) >= 85
                            ? '#16A34A'
                            : (bar.val ?? 0) >= 65
                            ? '#D97757'
                            : '#DC2626',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[#6B7280]">
              Click <strong>Run Live Scan ($0)</strong> above to inspect HTTP security headers, TLS certificates, SPF/DMARC/DNS, exposed `.env`/`.git` paths, CORS, and frontend JS bundles.
            </p>
          )}
        </div>

        {/* Live TLS / DNS / Subdomains Summary */}
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#D97757]" />
            TLS, Email Authentication & Subdomain Discovery
          </h2>
          {liveSummary ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="mini-tile rounded-xl p-3">
                <div>TLS / ALPN</div>
                <div className="text-base mt-1">
                  {liveSummary.tls?.protocol ?? '—'}{' '}
                  {liveSummary.tls?.alpnProtocol ? `(${liveSummary.tls.alpnProtocol})` : ''}
                </div>
              </div>
              <div className="mini-tile rounded-xl p-3">
                <div>Cert Expiry</div>
                <div className="text-base mt-1 tabular-nums">
                  {liveSummary.tls?.daysUntilExpiry ?? '—'}d
                </div>
              </div>
              <div className="mini-tile rounded-xl p-3">
                <div>SPF / DMARC</div>
                <div className="text-base mt-1">
                  {liveSummary.dns?.spfPolicy ?? '—'} / {liveSummary.dns?.dmarcPolicy ?? '—'}
                </div>
              </div>
              <div className="mini-tile rounded-xl p-3">
                <div>crt.sh / MDN</div>
                <div className="text-base mt-1 tabular-nums">
                  {liveSummary.externalIntel?.crtshSubdomains?.length ?? 0} subs ·{' '}
                  {liveSummary.externalIntel?.observatoryGrade ?? '—'}
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#6B7280]">
              TLS handshake, ALPN HTTP/2 detection, DNS email policies, and `crt.sh` Certificate Transparency subdomains appear after your first live scan.
            </p>
          )}
        </div>

        {/* Auto-Generated Tailored CSP Policy & Snippets (Pack 2 Cyber Power-Up) */}
        {liveSummary?.recommendedCsp?.policyHeader && (
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#D97757]" />
                Tailored CSP Policy Builder
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA]">
                Copy-Ready Edge & Server Snippets
              </span>
            </div>
            <p className="text-xs text-[#6B7280]">
              Synthesized automatically from live scripts, fonts, images, and analytics tags detected on your origin.
            </p>
            <div className="space-y-2 text-xs">
              <div className="font-semibold text-[#111827]">Recommended Header Value</div>
              <pre className="p-3 rounded-xl bg-[#111827] text-[#F9FAFB] font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                {liveSummary.recommendedCsp.policyHeader}
              </pre>
            </div>
            {liveSummary.recommendedCsp.nginxHeaderLine && (
              <details className="text-xs">
                <summary className="cursor-pointer font-semibold text-[#C26040]">
                  View Nginx, Express Helmet & Cloudflare Worker Snippets
                </summary>
                <div className="mt-2 space-y-2">
                  <pre className="p-2.5 rounded-lg bg-[#111827] text-[#F9FAFB] font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                    {`# Nginx\n${liveSummary.recommendedCsp.nginxHeaderLine}\n\n// Express / Helmet\n${liveSummary.recommendedCsp.expressHelmetSnippet ?? ''}\n\n// Cloudflare Edge / Transform Rule\n${liveSummary.recommendedCsp.cloudflareWorkerSnippet ?? ''}`}
                  </pre>
                </div>
              </details>
            )}
          </div>
        )}
      </div>

      {/* Right Column: Recent Runs & Gemini Guardrail */}
      <div className="space-y-5">
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#D97757]" />
            Gemini-Only Guardrail
          </h2>
          <div className="p-3 rounded-xl bg-[#FDF2EE] border border-[#F3D5CA] text-xs space-y-1">
            <div className="font-semibold text-[#C26040] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              Zero Anthropic Spend Enforced
            </div>
            <p className="text-[#4B5563]">
              All patches, triage & Playwright QA skills force{' '}
              <code className="font-mono">vendor=&quot;google&quot;</code> ({geminiStatus.totalGeminiPoolCount} key(s) in pool).
            </p>
          </div>
        </div>

        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-semibold">Recent Scan Runs</h2>
          {runs.length === 0 ? (
            <p className="text-xs text-[#6B7280]">No security scans recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {runs.slice(0, 6).map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between p-2.5 rounded-xl border border-[#E6E8EC] text-xs"
                >
                  <div>
                    <div className="font-semibold text-[#111827] uppercase">
                      {r.scanType} scan · {r.status}
                    </div>
                    <div className="text-[#6B7280]">
                      {stableDateTime(r.createdAt)}
                    </div>
                  </div>
                  <div className="font-bold tabular-nums text-[#D97757]">
                    {r.overallScore !== null ? `${r.overallScore}/100` : '…'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function SecurityFindingsTab({
  projectId,
  runId,
  issues,
  onUpdated,
}: {
  projectId: string;
  runId: string | null;
  issues: SecurityIssueRow[];
  onUpdated: () => Promise<void>;
}) {
  const [sevFilter, setSevFilter] = useState<string>('all');
  const [busyIssueId, setBusyIssueId] = useState<string | null>(null);
  const [triageLoading, setTriageLoading] = useState(false);
  const [triageResult, setTriageResult] = useState<{
    triageSummary: string;
    p0Immediate: string[];
    p1Sprint: string[];
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const visible = issues.filter((i) =>
    sevFilter === 'all' ? true : i.severity === sevFilter
  );

  async function updateIssueStatus(
    issueId: string,
    status: SecurityIssueRow['status']
  ) {
    if (!runId) return;
    setBusyIssueId(issueId);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/security/projects/${projectId}/audits/${runId}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ issueId, status }),
        }
      );
      if (!res.ok) throw new Error('Failed to update status');
      await onUpdated();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setBusyIssueId(null);
    }
  }

  async function generateGeminiPatch(issueId: string) {
    const taskId = `gemini-patch-${issueId}`;
    setBusyIssueId(issueId);
    setErrorMsg(null);
    startTrackedTask({
      id: taskId,
      suite: 'security',
      label: 'Generating Gemini Security Patch...',
      detail: 'Strict Gemini-only ($0 Claude)',
    });
    try {
      const res = await fetch(
        `/api/security/projects/${projectId}/ai-remediate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'patch', issueId }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Gemini remediation failed');
      finishTrackedTask(taskId, 'completed', {
        label: 'Gemini Fix Patch Ready',
        detail: 'Saved to issue & .docx playbook',
      });
      await onUpdated();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Gemini call failed';
      setErrorMsg(msg);
      finishTrackedTask(taskId, 'failed', {
        label: 'Gemini Fix Patch Failed',
        detail: msg,
      });
    } finally {
      setBusyIssueId(null);
    }
  }

  async function runGeminiTriage() {
    const taskId = `gemini-triage-${projectId}`;
    setTriageLoading(true);
    setErrorMsg(null);
    startTrackedTask({
      id: taskId,
      suite: 'security',
      label: 'Running Gemini P0/P1 Code Triage...',
      detail: 'Prioritizing active findings',
    });
    try {
      const res = await fetch(
        `/api/security/projects/${projectId}/ai-remediate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'triage', ...(runId ? { runId } : {}) }),
        }
      );
      const data = (await res.json()) as {
        error?: string;
        output?: {
          triageSummary: string;
          p0Immediate: string[];
          p1Sprint: string[];
        };
      };
      if (!res.ok) throw new Error(data.error ?? 'Gemini triage failed');
      if (data.output) setTriageResult(data.output);
      finishTrackedTask(taskId, 'completed', {
        label: 'Gemini P0/P1 Triage Ready',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Gemini triage failed';
      setErrorMsg(msg);
      finishTrackedTask(taskId, 'failed', {
        label: 'Gemini Triage Failed',
        detail: msg,
      });
    } finally {
      setTriageLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'critical', 'high', 'medium', 'low', 'info'] as const).map(
            (sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSevFilter(sev)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold uppercase cursor-pointer border ${
                  sevFilter === sev
                    ? 'bg-[#D97757] text-white border-[#D97757]'
                    : 'bg-white text-[#4B5563] border-[#E6E8EC]'
                }`}
              >
                {sev} (
                {sev === 'all'
                  ? issues.length
                  : issues.filter((i) => i.severity === sev).length}
                )
              </button>
            )
          )}
        </div>

        <button
          type="button"
          disabled={triageLoading || issues.length === 0}
          onClick={runGeminiTriage}
          className="btn-accent inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {triageLoading ? 'Triaging with Gemini...' : 'Gemini P0/P1 Triage'}
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {triageResult && (
        <div className="bg-white border border-[#F3D5CA] rounded-2xl p-5 space-y-3">
          <div className="text-sm font-bold text-[#C26040] flex items-center gap-2">
            <Sparkles className="w-4 h-4" />
            Gemini Triage Summary
          </div>
          <p className="text-xs text-[#374151]">{triageResult.triageSummary}</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA]">
              <div className="font-semibold text-[#B91C1C] mb-1">P0 Immediate</div>
              <ul className="list-disc pl-4 space-y-1 text-[#374151]">
                {triageResult.p0Immediate.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
            <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A]">
              <div className="font-semibold text-[#92400E] mb-1">P1 This Sprint</div>
              <ul className="list-disc pl-4 space-y-1 text-[#374151]">
                {triageResult.p1Sprint.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      <div className="bg-white border border-[#E6E8EC] rounded-2xl divide-y divide-[#F3F4F6]">
        {visible.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#6B7280] flex flex-col items-center gap-2">
            <CheckCircle2 className="w-6 h-6 text-[#16A34A]" />
            <span>No findings in this filter. Run a Live or Code scan to populate findings.</span>
          </div>
        ) : (
          visible.map((issue) => {
            const fix =
              issue.aiFixJson && typeof issue.aiFixJson === 'object'
                ? (issue.aiFixJson as {
                    rootCauseSummary?: string;
                    patchSnippet?: string;
                    verificationSteps?: string[];
                  })
                : null;
            return (
              <div key={issue.id} className="p-5 space-y-3">
                <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold uppercase border ${
                          SEVERITY_BADGE[issue.severity] ?? SEVERITY_BADGE.info
                        }`}
                      >
                        {issue.severity}
                      </span>
                      <span className="text-[11px] font-mono text-[#6B7280]">
                        {issue.ruleId}
                        {issue.cweId ? ` · ${issue.cweId}` : ''}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#4B5563]">
                        {issue.diffStatus}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-[#D97757] shrink-0" />
                      <span>{issue.title}</span>
                    </div>
                    <div className="text-xs font-mono text-[#6B7280] break-all">
                      {issue.urlOrFile}
                      {issue.lineNumber ? `:${issue.lineNumber}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Select
                      ariaLabel={`Status for ${issue.title}`}
                      value={issue.status}
                      disabled={busyIssueId === issue.id}
                      onChange={(val) =>
                        updateIssueStatus(
                          issue.id,
                          val as SecurityIssueRow['status']
                        )
                      }
                      options={[
                        { value: 'open', label: 'Open' },
                        { value: 'fixed', label: 'Fixed' },
                        { value: 'accepted_risk', label: 'Accepted Risk' },
                        { value: 'false_positive', label: 'False Positive' },
                      ]}
                      className="min-w-[140px]"
                    />

                    <button
                      type="button"
                      disabled={busyIssueId === issue.id}
                      onClick={() => generateGeminiPatch(issue.id)}
                      className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA] text-xs font-semibold hover:bg-[#FBEAE3] cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {busyIssueId === issue.id ? 'Thinking...' : 'Gemini Fix'}
                    </button>
                  </div>
                </div>

                {issue.description && (
                  <p className="text-xs text-[#4B5563]">{issue.description}</p>
                )}
                {issue.evidenceMasked && (
                  <div className="p-2.5 rounded-lg bg-[#F9FAFB] border border-[#E6E8EC] text-xs font-mono text-[#374151] overflow-x-auto">
                    Evidence (masked): {issue.evidenceMasked}
                  </div>
                )}
                {issue.recommendation && (
                  <p className="text-xs text-[#374151]">
                    <span className="font-semibold">Fix:</span> {issue.recommendation}
                  </p>
                )}

                {fix?.patchSnippet && (
                  <div className="p-3.5 rounded-xl bg-[#FDF2EE] border border-[#F3D5CA] space-y-2">
                    <div className="text-xs font-bold text-[#C26040]">
                      Gemini Remediation Patch
                    </div>
                    {fix.rootCauseSummary && (
                      <p className="text-xs text-[#374151]">{fix.rootCauseSummary}</p>
                    )}
                    <pre className="p-3 rounded-lg bg-[#111827] text-[#F9FAFB] text-xs font-mono overflow-x-auto whitespace-pre-wrap">
                      {fix.patchSnippet}
                    </pre>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
