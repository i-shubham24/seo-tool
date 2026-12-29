'use client';

import { useCallback, useEffect, useState } from 'react';
import { stableDateTime } from '@/lib/stable-format';
import { finishTrackedTask, startTrackedTask } from '@/lib/task-tracker';
import { Select } from '@/components/ui/Select';
import {
  Activity,
  Bot,
  Bug,
  CheckCircle2,
  FlaskConical,
  Sparkles,
  TrendingUp,
} from 'lucide-react';

interface EvolveOverviewData {
  feedbackRows: Array<{
    id: string;
    ruleId: string;
    filePattern: string | null;
    learnedSuppressionRegex: string | null;
    feedbackType: string;
    reason: string | null;
    criticConfidence: number;
    isActive: boolean;
    createdAt: string;
  }>;
  outcomeRows: Array<{
    id: string;
    targetUrl: string | null;
    changeCategory: string;
    baselineClicks: number;
    postClicks: number;
    baselinePosition: string;
    postPosition: string;
    effectivenessScore: number;
    verdict: 'win' | 'neutral' | 'regression';
    measuredAt: string;
  }>;
  incidentRows: Array<{
    id: string;
    suite: string;
    source: string;
    severity: string;
    routeOrWorker: string;
    maskedMessage: string;
    occurrenceCount: number;
    status: string;
    lastSeenAt: string;
  }>;
  proposalRows: Array<{
    id: string;
    suite: string;
    proposalKind: string;
    title: string;
    rationale: string;
    patchSummary: string | null;
    regressionTestCode: string | null;
    branchName?: string | null;
    prUrl?: string | null;
    prNumber?: number | null;
    testsOutputMasked?: string | null;
    verificationStatus: string;
    aiVendor: string;
    aiModel: string | null;
    createdAt: string;
  }>;
  evalRows: Array<{
    id: string;
    skillName: string;
    suite: string;
    versionTag: string;
    passRate: number;
    avgQualityScore: number;
    promoted: boolean;
    createdAt: string;
  }>;
}

export function SecurityEvolveTab({ projectId }: { projectId: string }) {
  const [data, setData] = useState<EvolveOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [goalSuite, setGoalSuite] = useState<'security' | 'seo' | 'platform'>('security');
  const [goalKind, setGoalKind] = useState<
    'bug_fix' | 'fp_calibration' | 'skill_tuning' | 'new_check' | 'feature_upgrade'
  >('feature_upgrade');
  const [goalText, setGoalText] = useState('');
  const [createPr, setCreatePr] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await fetch('/api/security/evolve', { cache: 'no-store' });
      if (res.ok) {
        setData((await res.json()) as EvolveOverviewData);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function runAction(
    key: string,
    payload: Record<string, unknown>,
    taskLabel: string
  ) {
    setBusyAction(key);
    setErrMsg(null);
    setStatusMsg(null);
    startTrackedTask({
      id: `evolve-${key}`,
      suite: 'security',
      label: taskLabel,
      detail: 'Executing Evolve Engine calibration...',
    });
    try {
      const res = await fetch('/api/security/evolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        error?: string;
        evaluatedCount?: number;
        wins?: number;
        regressions?: number;
        skillsChecked?: number;
      };
      if (!res.ok) throw new Error(json.error ?? 'Evolve action failed');
      finishTrackedTask(`evolve-${key}`, 'completed', {
        label: `${taskLabel} Done`,
        detail:
          typeof json.evaluatedCount === 'number'
            ? `${json.evaluatedCount} SEO tasks scored (${json.wins ?? 0} wins)`
            : typeof json.skillsChecked === 'number'
            ? `${json.skillsChecked} skills verified`
            : 'Updated live',
      });
      setStatusMsg(
        typeof json.evaluatedCount === 'number'
          ? `Measured ${json.evaluatedCount} completed SEO tasks (${json.wins ?? 0} wins, ${json.regressions ?? 0} regressions).`
          : typeof json.skillsChecked === 'number'
          ? `Verified ${json.skillsChecked} skill contracts.`
          : 'Evolve task queued / updated cleanly.'
      );
      await loadData();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Action failed';
      setErrMsg(msg);
      finishTrackedTask(`evolve-${key}`, 'failed', {
        label: `${taskLabel} Failed`,
        detail: msg,
      });
    } finally {
      setBusyAction(null);
    }
  }

  async function submitGoal(e: React.FormEvent) {
    e.preventDefault();
    if (!goalText.trim()) return;
    await runAction(
      'goal',
      {
        action: 'synthesize_proposal',
        projectId,
        suite: goalSuite,
        proposalKind: goalKind,
        goal: goalText.trim(),
        createPr,
      },
      `Synthesizing ${goalSuite.toUpperCase()} Evolution Proposal`
    );
    setGoalText('');
    setTimeout(() => void loadData(), 3500);
  }

  if (loading && !data) {
    return (
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-6 text-sm text-[#6B7280]">
        Loading Self-Improving Evolve Telemetry...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          {statusMsg}
        </div>
      )}
      {errMsg && (
        <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
          {errMsg}
        </div>
      )}

      {/* Control Strip & Feature/Bug Evolution Request Composer */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <form
          onSubmit={submitGoal}
          className="lg:col-span-2 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold flex items-center gap-2">
              <Bot className="w-4 h-4 text-[#D97757]" />
              Autonomous Feature & Fix Synthesizer
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA]">
              Gemini / Verified Test Output
            </span>
          </div>
          <p className="text-xs text-[#6B7280]">
            Describe a new SEO/Security capability, scanner gap, or bug fix. The Evolve worker synthesizes a scoped code patch specification + Vitest regression test for inspection or PR export.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              ariaLabel="Evolution target suite"
              value={goalSuite}
              onChange={(v) => setGoalSuite(v as 'security' | 'seo' | 'platform')}
              options={[
                { value: 'security', label: 'Security Suite (Gemini-Only)' },
                { value: 'seo', label: 'SEO & GEO Suite' },
                { value: 'platform', label: 'Core Platform / Workers' },
              ]}
            />
            <Select
              ariaLabel="Proposal type"
              value={goalKind}
              onChange={(v) =>
                setGoalKind(
                  v as
                    | 'bug_fix'
                    | 'fp_calibration'
                    | 'skill_tuning'
                    | 'new_check'
                    | 'feature_upgrade'
                )
              }
              options={[
                { value: 'feature_upgrade', label: 'Feature Upgrade' },
                { value: 'new_check', label: 'New Security / SEO Check' },
                { value: 'bug_fix', label: 'Bug Fix + Regression Test' },
                { value: 'fp_calibration', label: 'False-Positive Calibration' },
                { value: 'skill_tuning', label: 'AI Skill Prompt Evolution' },
              ]}
            />
          </div>
          <textarea
            rows={2}
            value={goalText}
            onChange={(e) => setGoalText(e.target.value)}
            placeholder="e.g. Add GraphQL introspection & rate-limit probe to live scanner + regression test"
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D1D5DB] text-xs"
            required
          />
          <label className="flex items-center gap-2 text-xs text-[#4B5563] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={createPr}
              onChange={(e) => setCreatePr(e.target.checked)}
              className="rounded border-[#D1D5DB] accent-[#D97757]"
            />
            <span>Also push verified branch & open GitHub PR (uses project connected repo PAT)</span>
          </label>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={busyAction === 'goal' || !goalText.trim()}
              className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {busyAction === 'goal' ? 'Queuing Synthesis...' : 'Synthesize Patch + Test'}
            </button>
            <button
              type="button"
              disabled={busyAction === 'seo-outcomes'}
              onClick={() =>
                runAction(
                  'seo-outcomes',
                  { action: 'evaluate_seo_outcomes', projectId },
                  'Measuring 14d SEO GSC Outcomes'
                )
              }
              className="px-3.5 py-2 rounded-xl bg-white border border-[#E6E8EC] text-xs font-semibold hover:bg-[#F9FAFB] cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <TrendingUp className="w-3.5 h-3.5 text-[#D97757]" />
              Measure SEO Outcomes
            </button>
            <button
              type="button"
              disabled={busyAction === 'skill-evals'}
              onClick={() =>
                runAction(
                  'skill-evals',
                  { action: 'run_skill_evals' },
                  'Benchmarking AI Skills'
                )
              }
              className="px-3.5 py-2 rounded-xl bg-white border border-[#E6E8EC] text-xs font-semibold hover:bg-[#F9FAFB] cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <FlaskConical className="w-3.5 h-3.5 text-[#D97757]" />
              Run Skill Checks
            </button>
          </div>
        </form>

        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#D97757]" />
            Learning Telemetry
          </h2>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="mini-tile rounded-xl p-3">
              <div>FP Calibrations</div>
              <div className="text-base font-bold mt-0.5 tabular-nums">
                {data?.feedbackRows.filter((f) => f.isActive).length ?? 0}
              </div>
            </div>
            <div className="mini-tile rounded-xl p-3">
              <div>SEO Outcomes</div>
              <div className="text-base font-bold mt-0.5 tabular-nums">
                {data?.outcomeRows.length ?? 0}
              </div>
            </div>
            <div className="mini-tile rounded-xl p-3">
              <div>Open Incidents</div>
              <div className="text-base font-bold mt-0.5 tabular-nums">
                {data?.incidentRows.filter((i) => i.status === 'open').length ?? 0}
              </div>
            </div>
            <div className="mini-tile rounded-xl p-3">
              <div>Proposals / PRs</div>
              <div className="text-base font-bold mt-0.5 tabular-nums">
                {data?.proposalRows.length ?? 0}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Generated Evolution Proposals */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#D97757]" />
          Generated Patch Proposals & Regression Tests ({data?.proposalRows.length ?? 0})
        </h2>
        {(data?.proposalRows.length ?? 0) === 0 ? (
          <p className="text-xs text-[#6B7280]">
            No evolution proposals generated yet. Enter a goal above or click Synthesize on any runtime incident.
          </p>
        ) : (
          <div className="space-y-3">
            {data?.proposalRows.map((p) => (
              <div
                key={p.id}
                className="p-4 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#111827]">
                    [{p.suite.toUpperCase()} · {p.proposalKind}] {p.title}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA]">
                      {p.verificationStatus} · {p.aiVendor}
                    </span>
                    {p.prUrl && (
                      <a
                        href={p.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0] hover:underline"
                      >
                        PR #{p.prNumber ?? ''}
                      </a>
                    )}
                    <span className="text-[11px] text-[#6B7280]">
                      {stableDateTime(p.createdAt)}
                    </span>
                  </div>
                </div>
                <p className="text-[#4B5563]">{p.rationale}</p>
                {p.patchSummary && (
                  <pre className="p-2.5 rounded-lg bg-[#111827] text-[#F9FAFB] font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                    {p.patchSummary}
                  </pre>
                )}
                {p.regressionTestCode && (
                  <details className="text-[11px]">
                    <summary className="cursor-pointer font-semibold text-[#C26040]">
                      View Generated Vitest / Playwright Regression Test
                    </summary>
                    <pre className="mt-2 p-2.5 rounded-lg bg-[#111827] text-[#F9FAFB] font-mono overflow-x-auto whitespace-pre-wrap">
                      {p.regressionTestCode}
                    </pre>
                  </details>
                )}
                {p.testsOutputMasked && (
                  <p className="text-[11px] text-[#6B7280] font-mono">
                    Runner: {p.testsOutputMasked}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bottom 2-column grid: Runtime Incidents & Learned FP Suppressions + SEO Outcomes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Bug className="w-4 h-4 text-[#D97757]" />
            Captured Runtime Incidents ({data?.incidentRows.length ?? 0})
          </h2>
          {(data?.incidentRows.length ?? 0) === 0 ? (
            <p className="text-xs text-[#6B7280]">
              Zero unhandled HTTP 500 or worker crash incidents captured cleanly.
            </p>
          ) : (
            <div className="space-y-2">
              {data?.incidentRows.slice(0, 12).map((inc) => (
                <div
                  key={inc.id}
                  className="p-3 rounded-xl border border-[#E6E8EC] text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#111827]">
                      {inc.source} · {inc.routeOrWorker} (x{inc.occurrenceCount})
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-[#FEF2F2] text-[#B91C1C]">
                      {inc.status}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-[#4B5563] break-all">
                    {inc.maskedMessage}
                  </div>
                  {inc.status === 'open' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          runAction(
                            `fix-${inc.id}`,
                            {
                              action: 'synthesize_proposal',
                              suite: inc.suite as 'seo' | 'security' | 'platform',
                              proposalKind: 'bug_fix',
                              incidentId: inc.id,
                              goal: `Fix runtime ${inc.source} in ${inc.routeOrWorker}: ${inc.maskedMessage.slice(0, 200)}`,
                            },
                            `Fixing ${inc.routeOrWorker}`
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-[#FDF2EE] text-[#C26040] border border-[#F3D5CA] text-[11px] font-semibold cursor-pointer"
                      >
                        Synthesize Fix + Test
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAction(
                            `res-${inc.id}`,
                            {
                              action: 'update_incident_status',
                              incidentId: inc.id,
                              status: 'resolved',
                            },
                            'Marking incident resolved'
                          )
                        }
                        className="px-2.5 py-1 rounded-lg border border-[#E6E8EC] text-[11px] text-[#4B5563] cursor-pointer"
                      >
                        Resolve
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#D97757]" />
            Learned Security Suppressions & SEO Outcomes
          </h2>
          <div className="space-y-2 max-h-[340px] overflow-y-auto">
            {(data?.feedbackRows.length ?? 0) === 0 &&
            (data?.outcomeRows.length ?? 0) === 0 ? (
              <p className="text-xs text-[#6B7280]">
                Mark any noisy finding as False Positive or complete SEO Action Plan tasks to train closed-loop calibration automatically.
              </p>
            ) : (
              <>
                {data?.feedbackRows.map((fb) => (
                  <div
                    key={fb.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[#E6E8EC] text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#111827] font-mono">
                        {fb.ruleId} ({fb.filePattern ?? 'all'}) · {fb.criticConfidence}% conf
                      </div>
                      <div className="text-[11px] text-[#6B7280] truncate">
                        {fb.reason}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        runAction(
                          `sup-${fb.id}`,
                          {
                            action: 'toggle_suppression',
                            feedbackId: fb.id,
                            isActive: !fb.isActive,
                          },
                          'Updating suppression rule'
                        )
                      }
                      className="px-2.5 py-1 rounded-lg border border-[#E6E8EC] text-[11px] font-semibold cursor-pointer shrink-0"
                    >
                      {fb.isActive ? 'Active' : 'Paused'}
                    </button>
                  </div>
                ))}
                {data?.outcomeRows.map((out) => (
                  <div
                    key={out.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[#E6E8EC] text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#111827]">
                        SEO {out.changeCategory} · {out.verdict.toUpperCase()} ({out.effectivenessScore}/100)
                      </div>
                      <div className="text-[11px] text-[#6B7280] truncate">
                        Clicks: {out.baselineClicks} → {out.postClicks} · Pos: {out.baselinePosition} → {out.postPosition}
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
