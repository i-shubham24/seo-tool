'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Plus, Send, Trash2 } from 'lucide-react';

interface ShareLinkRow {
  id: string;
  label: string;
  reportId: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  createdAt: string;
}

export function ShareLinksPanel({ projectId }: { projectId: string }) {
  const [links, setLinks] = useState<ShareLinkRow[]>([]);
  const [label, setLabel] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(30);
  const [creating, setCreating] = useState(false);
  const [freshUrl, setFreshUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function loadLinks() {
    const res = await fetch(`/api/agency/projects/${projectId}/share-links`);
    if (!res.ok) return;
    const json = (await res.json()) as { links: ShareLinkRow[] };
    setLinks(json.links ?? []);
  }

  useEffect(() => {
    void loadLinks();
  }, [projectId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim()) return;
    setCreating(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/share-links`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: label.trim(), expiresInDays }),
      });
      const json = (await res.json()) as {
        shareUrl?: string;
        sharePath?: string;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Failed to create share link.');
        return;
      }
      const resolvedUrl =
        json.sharePath && typeof window !== 'undefined'
          ? `${window.location.origin}${json.sharePath}`
          : (json.shareUrl ?? null);
      setFreshUrl(resolvedUrl);
      setLabel('');
      setStatusMsg('Share link created. Copy it now — the token is only shown once.');
      await loadLinks();
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id: string) {
    setErrorMsg(null);
    const res = await fetch(`/api/agency/projects/${projectId}/share-links`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      await loadLinks();
    }
  }

  async function handleSendDigest() {
    setSendingDigest(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${projectId}/reports/send-digest`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
      );
      const json = (await res.json()) as {
        sent?: boolean;
        reason?: string;
        error?: string;
        statusCode?: number;
      };
      if (!res.ok || !json.sent) {
        setErrorMsg(json.reason ?? json.error ?? `Webhook returned ${json.statusCode ?? res.status}`);
      } else {
        setStatusMsg('Weekly digest webhook delivered successfully.');
      }
    } finally {
      setSendingDigest(false);
    }
  }

  async function copyUrl() {
    if (!freshUrl) return;
    await navigator.clipboard.writeText(freshUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="mt-5 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6E8EC]">
        <div>
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <Link2 className="w-4 h-4 text-[#E85D3F]" />
            Share links &amp; digest
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Generate expiring read-only URLs (no login required) or push a live sprint digest to your configured Slack/Teams webhook.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSendDigest()}
          disabled={sendingDigest}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E6E8EC] bg-white hover:bg-[#F9FAFB] text-xs font-medium text-[#111827] cursor-pointer disabled:opacity-60"
        >
          <Send className="w-3.5 h-3.5" />
          {sendingDigest ? 'Sending...' : 'Send Digest Webhook'}
        </button>
      </div>

      {statusMsg && (
        <div className="px-3.5 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="px-3.5 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      {freshUrl && (
        <div className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] flex flex-wrap items-center justify-between gap-2 text-xs">
          <code className="text-[#111827] break-all">{freshUrl}</code>
          <button
            type="button"
            onClick={() => void copyUrl()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] font-medium cursor-pointer shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Link'}
          </button>
        </div>
      )}

      <form onSubmit={(e) => void handleCreate(e)} className="flex flex-wrap items-end gap-2.5">
        <div className="flex-1 min-w-[200px]">
          <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
            Snapshot Label
          </label>
          <input
            type="text"
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g., Executive Weekly Update — Dec"
            className="w-full px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
        </div>
        <div className="w-32">
          <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
            Expires (Days)
          </label>
          <input
            type="number"
            min={1}
            max={365}
            value={expiresInDays}
            onChange={(e) => setExpiresInDays(Number(e.target.value) || 30)}
            className="w-full px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-60"
        >
          <Plus className="w-3.5 h-3.5" />
          {creating ? 'Creating...' : 'Create Share Link'}
        </button>
      </form>

      {links.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E6E8EC] text-left text-[#6B7280]">
                <th className="py-2 pr-3">Label</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Views</th>
                <th className="py-2 pr-3">Expires</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6]">
              {links.map((link) => {
                const revoked = Boolean(link.revokedAt);
                const expired =
                  !revoked &&
                  link.expiresAt !== null &&
                  new Date(link.expiresAt) < new Date();
                return (
                  <tr key={link.id}>
                    <td className="py-2.5 pr-3 font-medium text-[#111827]">
                      {link.label}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full ${
                          revoked || expired
                            ? 'bg-[#FEF2F2] text-[#B91C1C]'
                            : 'bg-[#ECFDF5] text-[#059669]'
                        }`}
                      >
                        {revoked ? 'Revoked' : expired ? 'Expired' : 'Active'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-[#374151]">
                      {link.viewCount}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-[#6B7280]">
                      {link.expiresAt
                        ? new Date(link.expiresAt).toLocaleDateString()
                        : 'Never'}
                    </td>
                    <td className="py-2.5 text-right">
                      {!revoked && (
                        <button
                          type="button"
                          onClick={() => void handleRevoke(link.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E6E8EC] text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
