'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Send, X } from 'lucide-react';

interface PublicationStatus {
  latest: { publishedAt: string; publishedByName: string | null; sections: string[] } | null;
  available: {
    auditRun: { id: string; completedAt: string | null; pagesCrawled: number } | null;
    pageCheck: { batchId: string; pages: number; inspectedAt: string } | null;
    auditRunning: boolean;
    pageCheckRunning: boolean;
  };
  hasUnpublishedChanges: boolean;
}

function fmt(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/**
 * Publish to client (spec 14): freezes the current results into the copy the client sees.
 * Agency screens only; the API enforces the agency role.
 */
export function PublishToClientButton({ projectId }: { projectId: string }) {
  const [status, setStatus] = useState<PublicationStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justPublished, setJustPublished] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(`/api/agency/projects/${projectId}/publish`).catch(() => null);
    if (res?.ok) setStatus((await res.json()) as PublicationStatus);
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function publish() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: PublicationStatus; error?: string };
      if (!res.ok) throw new Error(body.error ?? 'Publishing failed');
      if (body.status) setStatus(body.status);
      setOpen(false);
      setJustPublished(true);
      setTimeout(() => setJustPublished(false), 4000);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const a = status?.available;
  const items: Array<{ label: string; detail: string; included: boolean }> = a
    ? [
        { label: 'Overview and analytics', detail: 'Search Console and Analytics numbers as they are now', included: true },
        {
          label: 'Site audit',
          detail: a.auditRun
            ? `Crawl of ${fmt(a.auditRun.completedAt)}, ${a.auditRun.pagesCrawled} pages${a.auditRunning ? ' (the audit running now is not included)' : ''}`
            : 'No finished audit yet',
          included: Boolean(a.auditRun),
        },
        {
          label: 'Page check',
          detail: a.pageCheck
            ? `Check of ${fmt(a.pageCheck.inspectedAt)}, ${a.pageCheck.pages} pages${a.pageCheckRunning ? ' (the check running now is not included)' : ''}`
            : 'No finished page check yet',
          included: Boolean(a.pageCheck),
        },
        { label: 'Performance, rankings and insights', detail: 'Latest stored results', included: true },
      ]
    : [];

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={status?.latest ? `Client sees results published ${fmt(status.latest.publishedAt)}` : 'Nothing published to the client yet'}
        className="relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-[#E6E8EC] bg-white text-[#111827] hover:bg-[#F9FAFB] cursor-pointer whitespace-nowrap"
      >
        {justPublished ? <Check className="w-3.5 h-3.5 text-[#047857]" /> : <Send className="w-3.5 h-3.5" />}
        <span>{justPublished ? 'Published' : 'Publish to client'}</span>
        {status?.hasUnpublishedChanges && !justPublished && (
          <span aria-label="Newer results not yet published" className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#E85D3F]" />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="publish-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setOpen(false);
          }}
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-[#E6E8EC] p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="publish-title" className="text-sm font-semibold text-[#111827]">
                  Publish to client
                </h2>
                <p className="text-xs text-[#6B7280] mt-1">
                  The client&apos;s login will show exactly these results until you publish again.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                disabled={busy}
                onClick={() => setOpen(false)}
                className="p-1 rounded-md text-[#6B7280] hover:bg-[#F3F4F6] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!status ? (
              <div className="py-6 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-[#9CA3AF]" />
              </div>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {items.map((it) => (
                  <li key={it.label} className="flex items-start gap-2">
                    <span
                      className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        it.included ? 'bg-[#D1FAE5] text-[#047857]' : 'bg-[#F3F4F6] text-[#9CA3AF]'
                      }`}
                    >
                      {it.included ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                    </span>
                    <div>
                      <div className="text-xs font-medium text-[#111827]">{it.label}</div>
                      <div className="text-[11px] text-[#6B7280]">{it.detail}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <p className="mt-4 text-[11px] text-[#6B7280]">
              {status?.latest
                ? `Client currently sees results published ${fmt(status.latest.publishedAt)}${
                    status.latest.publishedByName ? ` by ${status.latest.publishedByName}` : ''
                  }.`
                : 'Nothing has been published to this client yet.'}{' '}
              Tasks, approvals and reports keep working as before.
            </p>
            {error && (
              <p role="alert" className="mt-2 text-xs text-[#B91C1C]">
                {error}
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setOpen(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-medium border border-[#E6E8EC] bg-white text-[#374151] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !status}
                onClick={() => void publish()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-white bg-[#E85D3F] cursor-pointer disabled:opacity-60"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                {busy ? 'Publishing…' : 'Publish now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
