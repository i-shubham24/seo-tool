'use client';

import { useState } from 'react';
import { Activity, Gauge, Loader2, Upload, Wrench } from 'lucide-react';

export interface BulkCwvSnapshotItem {
  id: string;
  url: string;
  templateGroup: string;
  strategy: string;
  performanceScore: number | null;
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  ttfbMs: number | null;
  checkedAt: string;
}

export interface BotLogAnalysisItem {
  id: string;
  logFormat: string;
  totalLines: number;
  botRequestsCount: number;
  searchBotHitsJson: Record<string, number>;
  aiBotHitsJson: Record<string, number>;
  statusBreakdownJson: Record<string, number>;
  wastedCrawlPct: number;
  topWastedPathsJson: Array<{ path: string; status: number; hits: number }>;
  analyzedAt: string;
}

interface CrawlBudgetPlan {
  headline: string;
  robotsTxtSuggestions: string[];
  actionItems: Array<{
    priority: string;
    area: string;
    title: string;
    steps: string[];
  }>;
}

interface CwvAndBotLogsPanelProps {
  mode: 'agency' | 'portal';
  projectId: string;
  initialCwvSnapshots: BulkCwvSnapshotItem[];
  initialLogAnalyses: BotLogAnalysisItem[];
}

export function CwvAndBotLogsPanel({
  mode,
  projectId,
  initialCwvSnapshots,
  initialLogAnalyses,
}: CwvAndBotLogsPanelProps) {
  const [cwvRows, setCwvRows] = useState<BulkCwvSnapshotItem[]>(initialCwvSnapshots);
  const [logs, setLogs] = useState<BotLogAnalysisItem[]>(initialLogAnalyses);
  const [rawLogText, setRawLogText] = useState('');
  const [scanningCwv, setScanningCwv] = useState(false);
  const [analyzingLogs, setAnalyzingLogs] = useState(false);
  const [planningAi, setPlanningAi] = useState(false);
  const [aiPlan, setAiPlan] = useState<CrawlBudgetPlan | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const latestLog = logs[0] ?? null;

  async function refreshData() {
    if (mode !== 'agency') return;
    const res = await fetch(`/api/agency/projects/${projectId}/cwv-logs`);
    if (!res.ok) return;
    const json = await res.json();
    if (Array.isArray(json.cwvSnapshots)) setCwvRows(json.cwvSnapshots);
    if (Array.isArray(json.logAnalyses)) {
      setLogs(
        json.logAnalyses.map((l: Record<string, unknown>) => ({
          ...(l as unknown as BotLogAnalysisItem),
          wastedCrawlPct: Number(l.wastedCrawlPct ?? 0),
        }))
      );
    }
  }

  async function handleRunBulkCwv() {
    setScanningCwv(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/cwv-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_bulk_cwv', strategy: 'mobile', maxUrls: 5 }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? 'Bulk CWV scan failed');
        return;
      }
      await refreshData();
      setMsg(
        `Scanned ${(json.cwvSnapshots ?? []).length} templates via PageSpeed Insights.`
      );
    } finally {
      setScanningCwv(false);
    }
  }

  async function handleAnalyzeLogs(useSampleLog: boolean) {
    setAnalyzingLogs(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/cwv-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'analyze_logs',
          useSampleLog,
          ...(useSampleLog ? {} : { logContent: rawLogText }),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? 'Log analysis failed');
        return;
      }
      await refreshData();
      setMsg('Bot crawl-budget metrics parsed and saved safely (no visitor IPs stored).');
    } finally {
      setAnalyzingLogs(false);
    }
  }

  async function handleAiPlan() {
    setPlanningAi(true);
    setErr(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/cwv-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ai_crawl_budget_plan' }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErr(json.error ?? 'AI crawl-budget diagnosis failed');
        return;
      }
      setAiPlan(json.plan as CrawlBudgetPlan);
    } finally {
      setPlanningAi(false);
    }
  }

  return (
    <div className="mt-6 grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* Left: Multi-Template CWV Matrix */}
      <div className="xl:col-span-6 bg-white border border-[#E6E8EC] rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[#E85D3F]" />
            <h2 className="text-sm font-semibold text-[#111827]">
              Core Web Vitals by template
            </h2>
          </div>
          {mode === 'agency' && (
            <button
              type="button"
              disabled={scanningCwv}
              onClick={handleRunBulkCwv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              {scanningCwv ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Gauge className="w-3.5 h-3.5" />
              )}
              <span>Scan Templates</span>
            </button>
          )}
        </div>

        {msg && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-[#ECFDF5] text-[11px] text-[#065F46]">
            {msg}
          </div>
        )}
        {err && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-[#FEF2F2] text-[11px] text-[#B91C1C]">
            {err}
          </div>
        )}

        {cwvRows.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#6B7280]">
            No multi-template CWV scans recorded yet.
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
                  <th className="py-2 font-medium">Page</th>
                  <th className="py-2 font-medium">Score</th>
                  <th className="py-2 font-medium">LCP</th>
                  <th className="py-2 font-medium">INP</th>
                  <th className="py-2 font-medium">CLS</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6] tabular-nums">
                {cwvRows.slice(0, 8).map((row) => {
                  let label = row.templateGroup;
                  try {
                    const u = new URL(row.url);
                    label = `${u.hostname.replace(/^www\./, '')}${row.templateGroup}`;
                  } catch {}
                  return (
                    <tr key={row.id}>
                      <td className="py-2 font-medium text-[#111827] truncate max-w-[200px]" title={row.url}>
                        {label}
                      </td>
                      <td className="py-2 font-semibold">{row.performanceScore ?? '—'}</td>
                      <td className="py-2">{row.lcpMs ? `${(row.lcpMs / 1000).toFixed(2)}s` : '—'}</td>
                      <td className="py-2">{row.inpMs ? `${row.inpMs}ms` : '—'}</td>
                      <td className="py-2">{row.cls !== null ? row.cls.toFixed(2) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Right: Search & AI Bot Crawl-Budget Log Analyzer */}
      <div className="xl:col-span-6 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#4F7CAC]" />
            <h2 className="text-sm font-semibold text-[#111827]">
              Crawler activity
            </h2>
          </div>
          {mode === 'agency' && (
            <button
              type="button"
              disabled={planningAi || (!latestLog && cwvRows.length === 0)}
              onClick={handleAiPlan}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              {planningAi ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wrench className="w-3.5 h-3.5" />
              )}
              <span>Crawl Plan</span>
            </button>
          )}
        </div>

        {mode === 'agency' && (
          <div className="space-y-2">
            <textarea
              rows={3}
              value={rawLogText}
              onChange={(e) => setRawLogText(e.target.value)}
              placeholder="Paste Nginx/Apache Combined or Caddy JSON log lines here (IPs discarded in memory)..."
              className="w-full px-3 py-2 text-[11px] bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl font-mono"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={analyzingLogs || !rawLogText.trim()}
                onClick={() => void handleAnalyzeLogs(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Analyze Pasted Logs</span>
              </button>
              <button
                type="button"
                disabled={analyzingLogs}
                onClick={() => void handleAnalyzeLogs(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E6E8EC] bg-white text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] cursor-pointer"
              >
                <span>Load Sample Log</span>
              </button>
            </div>
          </div>
        )}

        {latestLog ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC]">
                <div className="text-[10px] text-[#6B7280]">Bot Requests</div>
                <div className="text-base font-semibold tabular-nums">
                  {latestLog.botRequestsCount}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC]">
                <div className="text-[10px] text-[#6B7280]">Crawl Waste %</div>
                <div className="text-base font-semibold tabular-nums text-[#E85D3F]">
                  {latestLog.wastedCrawlPct}%
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC]">
                <div className="text-[10px] text-[#6B7280]">AI Crawler Bots</div>
                <div className="text-base font-semibold tabular-nums">
                  {Object.values(latestLog.aiBotHitsJson ?? {}).reduce((a, b) => a + b, 0)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {Object.entries(latestLog.searchBotHitsJson ?? {}).map(([bot, cnt]) => (
                <span
                  key={bot}
                  className="px-2 py-0.5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] text-[11px]"
                >
                  {bot}: {cnt}
                </span>
              ))}
              {Object.entries(latestLog.aiBotHitsJson ?? {}).map(([bot, cnt]) => (
                <span
                  key={bot}
                  className="px-2 py-0.5 rounded-full bg-[#FFF4ED] text-[#C2410C] text-[11px]"
                >
                  {bot}: {cnt}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-[#6B7280]">
            No search or AI bot access log snapshot available yet.
          </div>
        )}

        {aiPlan && (
          <div className="p-3.5 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC] space-y-2 text-xs">
            <div className="font-semibold text-[#111827]">{aiPlan.headline}</div>
            {aiPlan.robotsTxtSuggestions.length > 0 && (
              <pre className="p-2 rounded-lg bg-white border border-[#E6E8EC] text-[11px] overflow-x-auto">
                {aiPlan.robotsTxtSuggestions.join('\n')}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
