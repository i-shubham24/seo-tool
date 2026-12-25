'use client';

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';

interface InspectionRow {
  id: string;
  inspectedUrl: string;
  verdict: string;
  coverageState: string | null;
  indexingState: string | null;
  pageFetchState: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  mobileUsabilityVerdict: string | null;
  richResultsVerdict: string | null;
  inspectedAt: string;
}

interface DriftFinding {
  field: string;
  severity: 'critical' | 'warning' | 'info';
  message: string;
}

interface DriftRow {
  id: string;
  targetUrl: string;
  driftDetected: boolean;
  driftSummaryJson: DriftFinding[];
  lastCheckedAt: string;
}

export function IndexationAndDriftPanel({
  projectId,
  defaultDomain,
}: {
  projectId: string;
  defaultDomain: string;
}) {
  const defaultUrl = defaultDomain.startsWith('http')
    ? defaultDomain
    : `https://${defaultDomain}/`;

  const [inspectUrl, setInspectUrl] = useState(defaultUrl);
  const [inspecting, setInspecting] = useState(false);
  const [snapshots, setSnapshots] = useState<InspectionRow[]>([]);

  const [driftUrl, setDriftUrl] = useState(defaultUrl);
  const [checkingDrift, setCheckingDrift] = useState(false);
  const [baselines, setBaselines] = useState<DriftRow[]>([]);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function loadAll() {
    const [iRes, dRes] = await Promise.all([
      fetch(`/api/agency/projects/${projectId}/indexation`),
      fetch(`/api/agency/projects/${projectId}/drift`),
    ]);
    if (iRes.ok) {
      const j = (await iRes.json()) as { snapshots: InspectionRow[] };
      setSnapshots(j.snapshots ?? []);
    }
    if (dRes.ok) {
      const j = (await dRes.json()) as { baselines: DriftRow[] };
      setBaselines(j.baselines ?? []);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [projectId]);

  async function handleInspect(e: React.FormEvent) {
    e.preventDefault();
    setInspecting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/indexation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: inspectUrl.trim() }),
      });
      const json = (await res.json()) as {
        snapshot?: InspectionRow;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(json.error ?? 'URL inspection failed.');
        return;
      }
      if (json.snapshot) {
        const created = json.snapshot;
        setSnapshots((prev) => [
          created,
          ...prev.filter((s) => s.id !== created.id),
        ]);
      }
      setStatusMsg('URL inspection snapshot saved.');
      void loadAll();
    } finally {
      setInspecting(false);
    }
  }

  async function handleCheckDrift(urlToCheck: string, resetBaseline = false) {
    setCheckingDrift(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/drift`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUrl: urlToCheck.trim(), resetBaseline }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorMsg(json.error ?? 'SEO drift check failed.');
        return;
      }
      setStatusMsg(
        resetBaseline ? 'SEO baseline saved.' : 'SEO contract re-checked against baseline.'
      );
      await loadAll();
    } finally {
      setCheckingDrift(false);
    }
  }

  async function handleDeleteBaseline(id: string) {
    const res = await fetch(`/api/agency/projects/${projectId}/drift`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) await loadAll();
  }

  return (
    <div className="mt-5 grid grid-cols-1 [&>*]:min-w-0 lg:grid-cols-2 gap-4">
      {/* 1. GSC URL Inspection / Indexation Monitor */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
        <div className="border-b border-[#E6E8EC] pb-3">
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <Search className="w-4 h-4 text-[#4361EE]" />
            Indexation monitor
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Inspect key money pages via the official Google Search Console URL Inspection API.
          </p>
        </div>

        {statusMsg && (
          <div className="px-3 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
            {errorMsg}
          </div>
        )}

        <form onSubmit={(e) => void handleInspect(e)} className="flex gap-2">
          <input
            type="url"
            required
            value={inspectUrl}
            onChange={(e) => setInspectUrl(e.target.value)}
            placeholder={defaultUrl}
            className="flex-1 min-w-0 px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
          <button
            type="submit"
            disabled={inspecting}
            className="px-3.5 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {inspecting ? 'Inspecting...' : 'Inspect URL'}
          </button>
        </form>

        {snapshots.length === 0 ? (
          <p className="text-xs text-[#6B7280]">No URL inspections logged yet.</p>
        ) : (
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {snapshots.map((s) => (
              <div
                key={s.id}
                className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#111827] truncate">
                    {s.inspectedUrl}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] shrink-0 ${
                      s.verdict === 'PASS'
                        ? 'bg-[#ECFDF5] text-[#059669]'
                        : 'bg-[#FFFBEB] text-[#92400E]'
                    }`}
                  >
                    {s.verdict}
                  </span>
                </div>
                <div className="text-[11px] text-[#6B7280]">
                  {s.coverageState ?? s.indexingState ?? 'Checked'} · Mobile:{' '}
                  {s.mobileUsabilityVerdict ?? '—'} · Rich Results:{' '}
                  {s.richResultsVerdict ?? '—'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. SEO drift guard */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
        <div className="border-b border-[#E6E8EC] pb-3">
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-[#4361EE]" />
            SEO drift guard
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Baseline title, canonical, robots, H1, and JSON-LD schemas to catch accidental deployment regressions.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCheckDrift(driftUrl, false);
          }}
          className="flex gap-2"
        >
          <input
            type="url"
            required
            value={driftUrl}
            onChange={(e) => setDriftUrl(e.target.value)}
            placeholder={defaultUrl}
            className="flex-1 min-w-0 px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
          <button
            type="submit"
            disabled={checkingDrift}
            className="px-3.5 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {checkingDrift ? 'Checking...' : 'Check / Baseline'}
          </button>
        </form>

        {baselines.length === 0 ? (
          <p className="text-xs text-[#6B7280]">No page baselines saved yet.</p>
        ) : (
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {baselines.map((b) => (
              <div
                key={b.id}
                className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[#111827] truncate">
                    {b.targetUrl}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] ${
                        b.driftDetected
                          ? 'bg-[#FEF2F2] text-[#B91C1C]'
                          : 'bg-[#ECFDF5] text-[#059669]'
                      }`}
                    >
                      {b.driftDetected ? (
                        <>
                          <AlertTriangle className="w-3 h-3" /> Drift
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3 h-3" /> Clean
                        </>
                      )}
                    </span>
                    <button
                      type="button"
                      title="Re-check"
                      onClick={() => void handleCheckDrift(b.targetUrl, false)}
                      className="p-1 rounded-lg border border-[#E6E8EC] hover:bg-white cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Delete baseline"
                      onClick={() => void handleDeleteBaseline(b.id)}
                      className="p-1 rounded-lg border border-[#E6E8EC] text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
                {Array.isArray(b.driftSummaryJson) && b.driftSummaryJson.length > 0 && (
                  <ul className="space-y-0.5 text-[11px] text-[#374151]">
                    {b.driftSummaryJson.map((f, idx) => (
                      <li key={`${b.id}-${idx}`}>
                        <span className="font-medium uppercase text-[10px] mr-1">
                          [{f.severity}]
                        </span>
                        {f.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
