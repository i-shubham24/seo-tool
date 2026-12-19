'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { ShareLinksPanel } from '@/components/reports/ShareLinksPanel';
import type { AppRole } from '@seo/db/schema';

export interface AgencyReportRow {
  id: string;
  projectId: string;
  title: string;
  periodStart: string;
  periodEnd: string;
  aiExecutiveSummary: string;
  metricsSnapshotJson: {
    headline?: string;
    keyWinsBullets?: string[];
    nextMonthPrioritiesBullets?: string[];
    _internalMeta?: {
      confidentialityLeaks?: string[];
      modelUsed?: string;
      generatedAt?: string;
    };
  };
  pdfStoragePath: string | null;
  publishedToClient: boolean;
  publishedAt: string | null;
  createdAt: string;
}

interface AgencyReportsClientProps {
  user: { name: string; email: string; role: AppRole };
  organization: {
    id: string;
    name: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  project: {
    id: string;
    name: string;
    domain: string;
  };
  initialReports: AgencyReportRow[];
}

export function AgencyReportsClient({
  user,
  organization,
  project,
  initialReports,
}: AgencyReportsClientProps) {
  const [reports, setReports] = useState<AgencyReportRow[]>(initialReports);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialReports[0]?.id ?? null
  );
  const selected = reports.find((r) => r.id === selectedId) ?? reports[0] ?? null;

  const [editTitle, setEditTitle] = useState(selected?.title ?? '');
  const [editSummary, setEditSummary] = useState(
    selected?.aiExecutiveSummary ?? ''
  );

  // Modal state
  const [showModal, setShowModal] = useState(false);
  const [reportType, setReportType] = useState<'weekly' | 'monthly'>('weekly');
  const [periodStart, setPeriodStart] = useState(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 7);
    return d.toISOString().slice(0, 10);
  });
  const [periodEnd, setPeriodEnd] = useState(() => {
    return new Date().toISOString().slice(0, 10);
  });
  const [analystNotes, setAnalystNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pollingReportId, setPollingReportId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (selected) {
      setEditTitle(selected.title);
      setEditSummary(selected.aiExecutiveSummary);
    }
  }, [selected?.id, selected?.title, selected?.aiExecutiveSummary]);

  useEffect(() => {
    if (!pollingReportId) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      try {
        const res = await fetch(`/api/agency/projects/${project.id}/reports`);
        if (res.ok) {
          const json = (await res.json()) as { reports: AgencyReportRow[] };
          const match = json.reports.find((r) => r.id === pollingReportId);
          if (match && match.pdfStoragePath) {
            setReports(json.reports);
            setSelectedId(match.id);
            setPollingReportId(null);
            setStatusMsg('Monthly report draft and PDF rendered.');
            return;
          }
        }
      } catch {
        // retry on next tick
      }
      if (tries >= 20) {
        setPollingReportId(null);
        setStatusMsg('PDF rendering still in progress. Refresh shortly.');
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [pollingReportId, project.id]);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportType,
          periodStart,
          periodEnd,
          ...(analystNotes.trim() ? { analystNotes: analystNotes.trim() } : {}),
        }),
      });
      const json = (await res.json()) as { reportId?: string; error?: string };
      if (!res.ok || !json.reportId) {
        setErrorMsg(json.error ?? 'Failed to enqueue monthly report');
        return;
      }
      setShowModal(false);
      setAnalystNotes('');
      setPollingReportId(json.reportId);
      setStatusMsg(
        'Queued executive narrative and Playwright white-label PDF render...'
      );
      const listRes = await fetch(`/api/agency/projects/${project.id}/reports`);
      if (listRes.ok) {
        const listJson = (await listRes.json()) as { reports: AgencyReportRow[] };
        setReports(listJson.reports);
        setSelectedId(json.reportId);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveAndRegenerate(regeneratePdf: boolean) {
    if (!selected) return;
    setSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${project.id}/reports/${selected.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: editTitle,
            aiExecutiveSummary: editSummary,
            regeneratePdf,
          }),
        }
      );
      const json = (await res.json()) as {
        report?: AgencyReportRow;
        error?: string;
      };
      if (!res.ok || !json.report) {
        setErrorMsg(json.error ?? 'Failed to save draft');
        return;
      }
      setReports((prev) =>
        prev.map((r) => (r.id === json.report!.id ? json.report! : r))
      );
      setStatusMsg(
        regeneratePdf
          ? 'Draft saved and PDF re-render queued.'
          : 'Draft narrative saved.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePublish() {
    if (!selected) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${project.id}/reports/${selected.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            publishedToClient: !selected.publishedToClient,
          }),
        }
      );
      const json = (await res.json()) as {
        report?: AgencyReportRow;
        error?: string;
      };
      if (!res.ok || !json.report) {
        setErrorMsg(json.error ?? 'Failed to update publish status');
        return;
      }
      setReports((prev) =>
        prev.map((r) => (r.id === json.report!.id ? json.report! : r))
      );
      setStatusMsg(
        json.report.publishedToClient
          ? 'Report published to client portal.'
          : 'Report unpublished back to agency draft.'
      );
    } finally {
      setSaving(false);
    }
  }

  const leaks =
    selected?.metricsSnapshotJson?._internalMeta?.confidentialityLeaks ?? [];

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor="#E85D3F"
      user={user}
      activeOrgId={organization.id}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <Link
            href={`/agency/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Overview
          </Link>
          <div>
            <h1 className="text-base font-semibold text-[#111827]">
              {project.name} — White-Label Client Reports
            </h1>
            <p className="text-xs text-[#6B7280]">{project.domain}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex max-w-full overflow-x-auto flex-nowrap rounded-xl bg-white border border-[#E6E8EC] p-0.5 text-xs">
            <Link
              href={`/agency/projects/${project.id}`}
              className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
            >
              Overview
            </Link>
            <Link
              href={`/agency/projects/${project.id}/health`}
              className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
            >
              Site Health
            </Link>
            <Link
              href={`/agency/projects/${project.id}/competitors`}
              className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
            >
              Competitors &amp; Gap
            </Link>
            <Link
              href={`/agency/projects/${project.id}/action-plan`}
              className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
            >
              Action Plan
            </Link>
            <Link
              href={`/agency/projects/${project.id}/backlinks`}
              className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
            >
              Backlinks
            </Link>
            <Link
              href={`/agency/projects/${project.id}/geo`}
              className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
            >
              AI Visibility
            </Link>
            <Link
              href={`/agency/projects/${project.id}/briefs`}
              className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
            >
              Content Briefs
            </Link>
            <Link
              href={`/agency/projects/${project.id}/reports`}
              className="px-3 py-1 rounded-lg bg-[#F3F4F6] text-[#111827] font-medium whitespace-nowrap"
            >
              Reports
            </Link>
          </div>

          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E85D3F] text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Generate Report</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-[#EFF6FF] border border-[#DBEAFE] text-xs text-[#1E40AF] flex items-center gap-2">
          {pollingReportId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-4 bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#E6E8EC]">
            <h2 className="text-sm font-semibold text-[#111827]">
              Report History
            </h2>
            <span className="text-xs text-[#6B7280] tabular-nums">
              {reports.length} total
            </span>
          </div>

          {reports.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#6B7280]">
              No reports generated yet.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {reports.map((rep) => {
                const active = selected?.id === rep.id;
                return (
                  <li key={rep.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(rep.id)}
                      className={`w-full text-left px-3.5 py-3 rounded-xl border transition-colors cursor-pointer ${
                        active
                          ? 'border-[#E85D3F] bg-[#FFF4ED]'
                          : 'border-[#E6E8EC] bg-white hover:bg-[#FAFAFB]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#111827] truncate">
                          {rep.title}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full shrink-0 ${
                            rep.publishedToClient
                              ? 'bg-[#ECFDF5] text-[#059669]'
                              : 'bg-[#F3F4F6] text-[#6B7280]'
                          }`}
                        >
                          {rep.publishedToClient ? 'Published' : 'Draft'}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-[#6B7280] tabular-nums">
                        {rep.periodStart} → {rep.periodEnd}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="xl:col-span-8">
          {!selected ? (
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-10 text-center text-sm text-[#6B7280]">
              Select a report draft or generate a new monthly client report.
            </div>
          ) : (
            <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6E8EC]">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#E85D3F]" />
                  <span className="text-xs font-semibold text-[#111827] tabular-nums">
                    {selected.periodStart} → {selected.periodEnd}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selected.pdfStoragePath && (
                    <a
                      href={`/api/agency/projects/${project.id}/reports/${selected.id}/download`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </a>
                  )}

                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleTogglePublish}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer ${
                      selected.publishedToClient
                        ? 'bg-[#ECFDF5] text-[#059669] border border-[#A7F3D0]'
                        : 'bg-[#111827] text-white'
                    }`}
                  >
                    {selected.publishedToClient ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {selected.publishedToClient
                        ? 'Unpublish'
                        : 'Publish to Client'}
                    </span>
                  </button>
                </div>
              </div>

              {leaks.length > 0 && (
                <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">
                      Confidentiality Guard Notice
                    </div>
                    <p className="mt-0.5">
                      Internal system terms were detected in the initial AI
                      draft (<code>{leaks.join(', ')}</code>). Edit the summary
                      below and regenerate the PDF before publishing.
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Report Title
                </label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Executive Summary Narrative
                </label>
                <textarea
                  rows={10}
                  value={editSummary}
                  onChange={(e) => setEditSummary(e.target.value)}
                  className="w-full px-3 py-2 text-xs leading-relaxed border border-[#E6E8EC] rounded-xl font-sans"
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSaveAndRegenerate(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E6E8EC] text-xs font-medium text-[#374151] cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Save Draft</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSaveAndRegenerate(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E85D3F] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Save & Regenerate PDF</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ShareLinksPanel projectId={project.id} />

      {/* Generate Monthly Report Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-md p-6">
            <h3 className="text-base font-semibold text-[#111827] mb-1">
              Generate Weekly or Monthly Client Report
            </h3>
            <p className="text-xs text-[#6B7280] mb-4">
              Auto-includes live GSC, GA4, Authority, CWV metrics plus client-visible <strong>Done This Week</strong> &amp; <strong>Planned Next Week</strong> sprint tasks inside a white-label PDF.
            </p>
            <form onSubmit={handleGenerate} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setReportType('weekly');
                    const end = new Date();
                    const start = new Date();
                    start.setUTCDate(end.getUTCDate() - 7);
                    setPeriodStart(start.toISOString().slice(0, 10));
                    setPeriodEnd(end.toISOString().slice(0, 10));
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-medium border cursor-pointer ${
                    reportType === 'weekly'
                      ? 'bg-[#111827] text-white border-[#111827]'
                      : 'bg-white text-[#374151] border-[#E6E8EC]'
                  }`}
                >
                  Weekly Report (7d)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReportType('monthly');
                    const s = new Date();
                    s.setUTCDate(1);
                    s.setUTCMonth(s.getUTCMonth() - 1);
                    const e = new Date();
                    e.setUTCDate(0);
                    setPeriodStart(s.toISOString().slice(0, 10));
                    setPeriodEnd(e.toISOString().slice(0, 10));
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-medium border cursor-pointer ${
                    reportType === 'monthly'
                      ? 'bg-[#111827] text-white border-[#111827]'
                      : 'bg-white text-[#374151] border-[#E6E8EC]'
                  }`}
                >
                  Monthly Report (30d)
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Period Start
                  </label>
                  <input
                    type="date"
                    required
                    value={periodStart}
                    onChange={(e) => setPeriodStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Period End
                  </label>
                  <input
                    type="date"
                    required
                    value={periodEnd}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Optional Analyst Notes
                </label>
                <textarea
                  rows={3}
                  value={analystNotes}
                  onChange={(e) => setAnalystNotes(e.target.value)}
                  placeholder="Context on launches, seasonal shifts, or priorities..."
                  className="w-full px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-xs font-medium rounded-xl border border-[#E6E8EC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-[#E85D3F] text-white cursor-pointer disabled:opacity-60"
                >
                  <span>{submitting ? 'Queueing...' : 'Create Draft PDF'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
