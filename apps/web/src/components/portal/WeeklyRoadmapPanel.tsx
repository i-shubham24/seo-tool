'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CalendarDays,
  CheckCircle2,
  Clock,
  FileText,
  MessageSquare,
  Send,
} from 'lucide-react';

interface WeeklyTaskItem {
  id: string;
  title: string;
  category: string;
  priority: string;
  status: string;
  targetUrl: string | null;
  targetKeyword: string | null;
  approvalStatus?: 'pending' | 'approved' | 'changes_requested';
  /** Exact on-page changes that will be published to the CMS once approved. */
  publishPayloadJson?: {
    targetUrl: string;
    seoTitle?: string;
    metaDescription?: string;
    jsonLd?: string;
  } | null;
}

interface TaskCommentRow {
  id: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

interface WeeklySummary {
  canApproveAndComment?: boolean;
  pulse7d: {
    clicks: number;
    prevClicks: number;
    impressions: number;
    prevImpressions: number;
    avgPosition: number;
    prevAvgPosition: number;
    ga4Sessions: number;
    ga4Conversions: number;
  };
  doneThisWeek: WeeklyTaskItem[];
  inProgressThisWeek: WeeklyTaskItem[];
  plannedNextWeek: WeeklyTaskItem[];
  publishedReports: Array<{
    id: string;
    reportType: string;
    title: string;
    periodStart: string;
    periodEnd: string;
    hasPdf: boolean;
  }>;
}

function approvalBadge(status?: string) {
  if (status === 'approved') {
    return (
      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
        Approved
      </span>
    );
  }
  if (status === 'changes_requested') {
    return (
      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[#B91C1C]">
        Changes Requested
      </span>
    );
  }
  return null;
}

export function WeeklyRoadmapPanel({
  projectId,
  mode,
}: {
  projectId: string;
  mode: 'agency' | 'portal';
}) {
  const [data, setData] = useState<WeeklySummary | null>(null);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [comments, setComments] = useState<Record<string, TaskCommentRow[]>>({});
  const [draftComment, setDraftComment] = useState('');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  async function loadSummary() {
    const res = await fetch(`/api/portal/projects/${projectId}/weekly-summary`);
    if (!res.ok) return;
    const json = (await res.json()) as WeeklySummary;
    setData(json);
  }

  useEffect(() => {
    void loadSummary();
  }, [projectId]);

  async function toggleComments(taskId: string) {
    if (openTaskId === taskId) {
      setOpenTaskId(null);
      return;
    }
    setOpenTaskId(taskId);
    const res = await fetch(
      `/api/portal/projects/${projectId}/tasks/${taskId}/comments`
    );
    if (res.ok) {
      const json = (await res.json()) as { comments: TaskCommentRow[] };
      setComments((prev) => ({ ...prev, [taskId]: json.comments ?? [] }));
    }
  }

  async function handleApproval(
    taskId: string,
    approvalStatus: 'approved' | 'changes_requested'
  ) {
    setBusyTaskId(taskId);
    try {
      const res = await fetch(
        `/api/portal/projects/${projectId}/tasks/${taskId}/approval`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ approvalStatus }),
        }
      );
      if (res.ok) await loadSummary();
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handlePostComment(taskId: string, e: React.FormEvent) {
    e.preventDefault();
    if (!draftComment.trim()) return;
    setBusyTaskId(taskId);
    try {
      const res = await fetch(
        `/api/portal/projects/${projectId}/tasks/${taskId}/comments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: draftComment.trim() }),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as { comment: TaskCommentRow };
        setComments((prev) => ({
          ...prev,
          [taskId]: [...(prev[taskId] ?? []), json.comment],
        }));
        setDraftComment('');
      }
    } finally {
      setBusyTaskId(null);
    }
  }

  if (!data) return null;

  const canAct = Boolean(data.canApproveAndComment);

  function renderTaskRow(t: WeeklyTaskItem) {
    const isOpen = openTaskId === t.id;
    const thread = comments[t.id] ?? [];
    return (
      <li
        key={t.id}
        className="p-2.5 rounded-lg bg-white border border-[#E6E8EC] space-y-2"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 text-xs">
            <strong className="text-[#111827]">{t.title}</strong>{' '}
            <span className="text-[11px] text-[#6B7280]">
              ({t.category.replace(/_/g, ' ')})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {approvalBadge(t.approvalStatus)}
            <button
              type="button"
              onClick={() => void toggleComments(t.id)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151] text-[11px] cursor-pointer"
            >
              <MessageSquare className="w-3 h-3" />
              Notes
            </button>
          </div>
        </div>

        {t.publishPayloadJson && (
          <div className="rounded-lg bg-[#FAFAFB] border border-[#E6E8EC] p-2.5 text-[11px] space-y-1.5">
            <div className="font-medium text-[#111827]">
              Proposed change to{' '}
              <span className="font-normal text-[#6B7280] break-all">{t.publishPayloadJson.targetUrl}</span>
            </div>
            {t.publishPayloadJson.seoTitle && (
              <div>
                <span className="text-[#6B7280]">Title tag: </span>
                <span className="text-[#111827]">{t.publishPayloadJson.seoTitle}</span>
              </div>
            )}
            {t.publishPayloadJson.metaDescription && (
              <div>
                <span className="text-[#6B7280]">Meta description: </span>
                <span className="text-[#111827]">{t.publishPayloadJson.metaDescription}</span>
              </div>
            )}
            {t.publishPayloadJson.jsonLd && (
              <div className="text-[#6B7280]">Includes structured data (JSON-LD).</div>
            )}
            <div className="text-[#9CA3AF]">
              Approving lets your SEO team publish exactly this change to your website.
            </div>
          </div>
        )}

        {canAct && t.status !== 'done' && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busyTaskId === t.id}
              onClick={() => void handleApproval(t.id, 'approved')}
              className="px-2 py-0.5 rounded-lg bg-[#ECFDF5] text-[#059669] text-[11px] font-medium cursor-pointer disabled:opacity-60"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busyTaskId === t.id}
              onClick={() => void handleApproval(t.id, 'changes_requested')}
              className="px-2 py-0.5 rounded-lg bg-[#FFF4ED] text-[#C2410C] text-[11px] font-medium cursor-pointer disabled:opacity-60"
            >
              Request Changes
            </button>
          </div>
        )}

        {isOpen && (
          <div className="pt-2 border-t border-[#E6E8EC] space-y-2">
            {thread.length === 0 ? (
              <p className="text-[11px] text-[#6B7280]">No comments yet.</p>
            ) : (
              <div className="space-y-1.5">
                {thread.map((c) => (
                  <div
                    key={c.id}
                    className="p-2 rounded-lg bg-[#FAFAFB] border border-[#E6E8EC] text-[11px]"
                  >
                    <div className="font-medium text-[#111827]">
                      {c.authorName}{' '}
                      <span className="font-normal text-[#6B7280]">
                        · {new Date(c.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="text-[#374151] mt-0.5">{c.body}</p>
                  </div>
                ))}
              </div>
            )}
            {canAct && (
              <form
                onSubmit={(e) => void handlePostComment(t.id, e)}
                className="flex gap-1.5"
              >
                <input
                  type="text"
                  value={draftComment}
                  onChange={(e) => setDraftComment(e.target.value)}
                  placeholder="Add feedback or question..."
                  className="flex-1 min-w-0 px-2.5 py-1 text-[11px] rounded-lg border border-[#E6E8EC] bg-[#F9FAFB]"
                />
                <button
                  type="submit"
                  disabled={busyTaskId === t.id}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-[11px] font-medium cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                </button>
              </form>
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="mb-5 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E8EC] pb-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <CalendarDays className="w-4 h-4 text-[#4361EE]" />
            <span>This week vs. last week</span>
          </h2>
          <p className="text-[11px] text-[#6B7280] mt-0.5">
            Last 7 days compared with the 7 days before, plus this week&apos;s completed and planned work.
          </p>
        </div>
        <Link
          href={
            mode === 'agency'
              ? `/agency/projects/${projectId}/action-plan`
              : `/portal/projects/${projectId}/reports`
          }
          className="text-xs font-medium text-[#4361EE] hover:underline"
        >
          {mode === 'agency'
            ? 'Open action plan →'
            : 'View All Reports →'}
        </Link>
      </div>

      {/* 7-day pulse */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC]">
          <div className="text-[#6B7280] text-[11px]">Clicks (7d)</div>
          <div className="text-base font-semibold text-[#111827] tabular-nums">
            {data.pulse7d.clicks}{' '}
            <span className="text-[11px] font-normal text-[#6B7280]">
              vs {data.pulse7d.prevClicks}
            </span>
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC]">
          <div className="text-[#6B7280] text-[11px]">Impressions (7d)</div>
          <div className="text-base font-semibold text-[#111827] tabular-nums">
            {data.pulse7d.impressions}{' '}
            <span className="text-[11px] font-normal text-[#6B7280]">
              vs {data.pulse7d.prevImpressions}
            </span>
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC]">
          <div className="text-[#6B7280] text-[11px]">Avg Position (7d)</div>
          <div className="text-base font-semibold text-[#111827] tabular-nums">
            {data.pulse7d.avgPosition > 0 ? `#${data.pulse7d.avgPosition}` : '—'}{' '}
            <span className="text-[11px] font-normal text-[#6B7280]">
              {data.pulse7d.prevAvgPosition > 0
                ? `vs #${data.pulse7d.prevAvgPosition}`
                : ''}
            </span>
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC]">
          <div className="text-[#6B7280] text-[11px]">GA4 Organic Sessions (7d)</div>
          <div className="text-base font-semibold text-[#111827] tabular-nums">
            {data.pulse7d.ga4Sessions}{' '}
            <span className="text-[11px] font-normal text-[#6B7280]">
              ({data.pulse7d.ga4Conversions} conv)
            </span>
          </div>
        </div>
      </div>

      {/* Done this week / Next Week */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="p-3.5 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2">
          <h3 className="font-semibold text-[#111827] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#059669]" />
            <span>Done this week ({data.doneThisWeek.length})</span>
          </h3>
          {data.doneThisWeek.length === 0 ? (
            <p className="text-[#6B7280] text-[11px]">
              No completed tasks logged yet this week.
            </p>
          ) : (
            <ul className="space-y-2">
              {data.doneThisWeek.slice(0, 6).map(renderTaskRow)}
            </ul>
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] space-y-2">
          <h3 className="font-semibold text-[#111827] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Planned next week ({data.plannedNextWeek.length})</span>
          </h3>
          {data.plannedNextWeek.length === 0 ? (
            <p className="text-[#6B7280] text-[11px]">
              Next week&apos;s roadmap will appear here once scheduled.
            </p>
          ) : (
            <ul className="space-y-2">
              {data.plannedNextWeek.slice(0, 6).map(renderTaskRow)}
            </ul>
          )}
        </div>
      </div>

      {data.publishedReports.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
          <span className="text-[#6B7280] flex items-center gap-1">
            <FileText className="w-3.5 h-3.5" /> Latest Published:
          </span>
          {data.publishedReports.slice(0, 3).map((r) => (
            <a
              key={r.id}
              href={`/api/portal/reports/${r.id}/download`}
              className="px-2.5 py-1 rounded-full bg-[#F3F4F6] text-[#111827] hover:bg-[#E5E7EB]"
            >
              {r.reportType === 'weekly' ? 'Weekly' : 'Monthly'}: {r.periodStart}{' '}
              → {r.periodEnd}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
