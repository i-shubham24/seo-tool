'use client';

import { useEffect, useState } from 'react';
import { stableDate } from '@/lib/stable-format';
import {
  Check,
  Copy,
  Globe,
  ListChecks,
  Loader2,
  Wrench,
} from 'lucide-react';

interface AuditTicket {
  title: string;
  impact: 'high' | 'medium' | 'low';
  effort: 'low' | 'medium' | 'high';
  affectedUrlsCount: number;
  fixSteps: string[];
}

interface TechnicalFixResult {
  modelUsed: string;
  estimatedCostMicroUsd: number;
  output: {
    summary: string;
    criticalBlockers: AuditTicket[];
    quickWins: AuditTicket[];
  };
}

interface GeoCitabilityResult {
  modelUsed: string;
  estimatedCostMicroUsd: number;
  output: {
    geoReadinessScore: number;
    citabilityStrengths: string[];
    missingEntitySignals: string[];
    llmsTxtDraft: string;
    actionPlan: Array<{
      priority: 'high' | 'medium' | 'low';
      category: string;
      title: string;
      targetUrl: string;
      rationale: string;
      implementationSteps: string[];
    }>;
  };
}

/** Reads a reply as JSON without throwing on HTML error pages (e.g. a Cloudflare 52x). */
async function readJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {
      error:
        res.status >= 520
          ? `The server did not answer in time (HTTP ${res.status}). Please try again.`
          : `Unexpected reply from the server (HTTP ${res.status}).`,
    };
  }
}

/** Starts a background AI task and polls it until the result is ready (up to ~6 minutes). */
async function runAiJob(url: string): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const start = await fetch(url, { method: 'POST' });
  const started = await readJson(start);
  if (!start.ok || typeof started.jobId !== 'string') {
    return { ok: false, error: (started.error as string) ?? 'Could not start the AI task' };
  }
  const deadline = Date.now() + 6 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${url}?job=${encodeURIComponent(started.jobId)}`, { cache: 'no-store' });
    if (res.status === 202) continue;
    const json = await readJson(res);
    if (!res.ok || json.error) return { ok: false, error: (json.error as string) ?? 'The AI task failed' };
    return { ok: true, data: json };
  }
  return { ok: false, error: 'The AI task is taking too long. Please try again in a minute.' };
}

export function SiteHealthAiPanels({
  projectId,
  hasCompletedAudit = true,
}: {
  projectId: string;
  hasCompletedAudit?: boolean;
}) {
  const [fixLoading, setFixLoading] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const [fixData, setFixData] = useState<TechnicalFixResult | null>(null);

  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoData, setGeoData] = useState<GeoCitabilityResult | null>(null);
  const [copiedLlms, setCopiedLlms] = useState(false);
  const [fixSavedAt, setFixSavedAt] = useState<string | null>(null);
  const [geoSavedAt, setGeoSavedAt] = useState<string | null>(null);

  // Show the last paid result again after a refresh (docs/17), until it is run again.
  useEffect(() => {
    let cancelled = false;
    async function loadSaved(path: string, apply: (data: unknown, savedAt: string) => void) {
      try {
        const res = await fetch(`/api/agency/projects/${projectId}/ai/${path}`);
        if (!res.ok) return;
        const json = (await res.json()) as { saved?: { result: unknown; savedAt: string } | null };
        if (!cancelled && json.saved?.result) apply(json.saved.result, json.saved.savedAt);
      } catch {
        // Nothing saved yet is fine; the Run buttons still work.
      }
    }
    void loadSaved('technical-fixes', (d, at) => {
      setFixData((cur) => cur ?? (d as TechnicalFixResult));
      setFixSavedAt(at);
    });
    void loadSaved('geo-audit', (d, at) => {
      setGeoData((cur) => cur ?? (d as GeoCitabilityResult));
      setGeoSavedAt(at);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  async function runTechnicalFixes() {
    setFixLoading(true);
    setFixError(null);
    try {
      const out = await runAiJob(`/api/agency/projects/${projectId}/ai/technical-fixes`);
      if (!out.ok) {
        setFixError(out.error);
        return;
      }
      setFixData(out.data as TechnicalFixResult);
      setFixSavedAt(new Date().toISOString());
    } catch {
      setFixError('Could not reach the server. Check your connection and try again.');
    } finally {
      setFixLoading(false);
    }
  }

  async function runGeoAudit() {
    setGeoLoading(true);
    setGeoError(null);
    try {
      const out = await runAiJob(`/api/agency/projects/${projectId}/ai/geo-audit`);
      if (!out.ok) {
        setGeoError(out.error);
        return;
      }
      setGeoData(out.data as GeoCitabilityResult);
      setGeoSavedAt(new Date().toISOString());
    } catch {
      setGeoError('Could not reach the server. Check your connection and try again.');
    } finally {
      setGeoLoading(false);
    }
  }

  async function copyLlmsTxt(text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedLlms(true);
    setTimeout(() => setCopiedLlms(false), 1800);
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 mt-5">
      {/* Fix prioritizer */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-[#4361EE]" />
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">
                Fix prioritizer
              </h2>
              <p className="text-[11px] text-[#6B7280]">
                Clusters technical audit issues &amp; CWV into engineering tickets
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={fixLoading || !hasCompletedAudit}
            onClick={runTechnicalFixes}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {fixLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ListChecks className="w-3.5 h-3.5" />
            )}
            <span>{fixLoading ? 'Analyzing...' : 'Prioritize Fixes'}</span>
          </button>
        </div>

        {fixError && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-[#FEF2F2] text-xs text-[#B91C1C]">
            {fixError}
          </div>
        )}

        {!fixData ? (
          <p className="mt-4 text-xs text-[#6B7280]">
            {hasCompletedAudit
              ? 'Click Prioritize Fixes to generate grouped Critical Blockers and Quick Wins from the latest completed crawl.'
              : 'Run a Technical Audit first to prioritize fixes.'}
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            {fixSavedAt && <SavedNote at={fixSavedAt} />}
            <p className="text-xs text-[#374151] leading-relaxed bg-[#FAFAFB] p-3 rounded-xl border border-[#E6E8EC]">
              {fixData.output.summary}
            </p>

            <div>
              <h3 className="text-xs font-semibold text-[#B91C1C] mb-2">
                Critical Blockers ({fixData.output.criticalBlockers.length})
              </h3>
              <div className="space-y-2">
                {fixData.output.criticalBlockers.map((t, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2]/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#111827]">
                        {t.title}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E6E8EC] tabular-nums shrink-0">
                        {t.affectedUrlsCount} URLs · {t.effort} effort
                      </span>
                    </div>
                    <ul className="mt-1.5 list-disc list-inside text-[11px] text-[#374151] space-y-0.5">
                      {t.fixSteps.map((step, sIdx) => (
                        <li key={sIdx}>{step}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-[#059669] mb-2">
                Quick Wins ({fixData.output.quickWins.length})
              </h3>
              <div className="space-y-2">
                {fixData.output.quickWins.map((t, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#111827]">
                        {t.title}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E6E8EC] tabular-nums shrink-0">
                        {t.affectedUrlsCount} URLs · {t.impact} impact
                      </span>
                    </div>
                    <ul className="mt-1.5 list-disc list-inside text-[11px] text-[#374151] space-y-0.5">
                      {t.fixSteps.map((step, sIdx) => (
                        <li key={sIdx}>{step}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* GEO & AI Citability Audit */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#4361EE]" />
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">
                AI search readiness
              </h2>
              <p className="text-[11px] text-[#6B7280]">
                Evaluates llms.txt, entity schema & LLM answer-engine readiness
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={geoLoading || !hasCompletedAudit}
            onClick={runGeoAudit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4361EE] text-white text-xs font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            {geoLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Globe className="w-3.5 h-3.5" />
            )}
            <span>{geoLoading ? 'Auditing GEO...' : 'Run GEO Audit'}</span>
          </button>
        </div>

        {geoError && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-[#FEF2F2] text-xs text-[#B91C1C]">
            {geoError}
          </div>
        )}

        {!geoData ? (
          <p className="mt-4 text-xs text-[#6B7280]">
            {hasCompletedAudit ? (
              <>
                Click Run GEO Audit to score AI-search citability and draft a
                ready-to-deploy <code>llms.txt</code> file.
              </>
            ) : (
              <>
                Run a Technical Audit first to score GEO citability and draft a <code>llms.txt</code> file.
              </>
            )}
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            {geoSavedAt && <SavedNote at={geoSavedAt} />}
            <div className="flex items-center justify-between p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC]">
              <span className="text-xs font-medium text-[#374151]">
                AI Citability Readiness Score
              </span>
              <span className="text-lg font-bold text-[#111827] tabular-nums">
                {geoData.output.geoReadinessScore} / 100
              </span>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <h3 className="text-xs font-semibold text-[#111827]">
                  Draft <code>llms.txt</code>
                </h3>
                <button
                  type="button"
                  onClick={() => copyLlmsTxt(geoData.output.llmsTxtDraft)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E6E8EC] text-[11px] text-[#374151] hover:bg-[#F9FAFB] cursor-pointer"
                >
                  {copiedLlms ? (
                    <Check className="w-3 h-3 text-[#059669]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedLlms ? 'Copied' : 'Copy llms.txt'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC] text-[11px] text-[#374151] whitespace-pre-wrap max-h-44 overflow-y-auto">
                {geoData.output.llmsTxtDraft}
              </pre>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-[#111827] mb-1.5">
                AI search action plan ({geoData.output.actionPlan.length})
              </h3>
              <ul className="space-y-2">
                {geoData.output.actionPlan.map((item, idx) => (
                  <li
                    key={idx}
                    className="p-2.5 rounded-xl border border-[#E6E8EC] bg-white text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#111827]">
                        {item.title}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] uppercase shrink-0">
                        {item.priority}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6B7280] mt-0.5">
                      {item.rationale}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** "Saved" marker for a kept paid result (docs/17). */
function SavedNote({ at }: { at: string }) {
  return (
    <p className="text-[11px] text-[#6B7280]">
      Saved {stableDate(at)}. It stays here until you run it again.
    </p>
  );
}
