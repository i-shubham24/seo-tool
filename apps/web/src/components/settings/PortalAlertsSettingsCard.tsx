'use client';

import { useState } from 'react';
import { Bell, CheckCircle2, Globe } from 'lucide-react';

export interface PortalAlertsSettings {
  customPortalDomain: string | null;
  digestWebhookUrl: string | null;
  digestEmailTo: string | null;
  notifyOnReportPublish: boolean;
  notifyOnCriticalRegression: boolean;
}

interface PortalAlertsSettingsCardProps {
  isSuperAdmin: boolean;
  initialSettings: PortalAlertsSettings;
}

export function PortalAlertsSettingsCard({
  isSuperAdmin,
  initialSettings,
}: PortalAlertsSettingsCardProps) {
  const [customDomain, setCustomDomain] = useState(
    initialSettings.customPortalDomain ?? ''
  );
  const [webhookUrl, setWebhookUrl] = useState(
    initialSettings.digestWebhookUrl ?? ''
  );
  const [emailTo, setEmailTo] = useState(initialSettings.digestEmailTo ?? '');
  const [notifyPublish, setNotifyPublish] = useState(
    initialSettings.notifyOnReportPublish
  );
  const [notifyRegression, setNotifyRegression] = useState(
    initialSettings.notifyOnCriticalRegression
  );
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setSaving(true);
    setSavedMsg(null);
    setErrMsg(null);
    try {
      const res = await fetch('/api/agency/notifications', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customPortalDomain: customDomain.trim() || null,
          digestWebhookUrl: webhookUrl.trim() || null,
          digestEmailTo: emailTo.trim() || null,
          notifyOnReportPublish: notifyPublish,
          notifyOnCriticalRegression: notifyRegression,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrMsg(json.error ?? 'Failed to save alert settings');
        return;
      }
      setSavedMsg('White-label CNAME and digest webhook settings saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mt-5 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
      <div className="flex items-center justify-between pb-3 border-b border-[#E6E8EC]">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#E85D3F]" />
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">
              White-Label Portal CNAME &amp; Digest Webhooks
            </h2>
            <p className="text-[11px] text-[#6B7280]">
              Fires Slack/CRM webhooks on client report publishing and stores custom portal CNAME routing.
            </p>
          </div>
        </div>
      </div>

      {savedMsg && (
        <div className="px-3.5 py-2 rounded-xl bg-[#ECFDF5] text-xs text-[#065F46] flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{savedMsg}</span>
        </div>
      )}
      {errMsg && (
        <div className="px-3.5 py-2 rounded-xl bg-[#FEF2F2] text-xs text-[#B91C1C]">
          {errMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div>
          <label className="block text-[11px] font-medium text-[#374151] mb-1">
            Custom Portal Domain (CNAME)
          </label>
          <div className="relative">
            <Globe className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              disabled={!isSuperAdmin}
              value={customDomain}
              onChange={(e) => setCustomDomain(e.target.value)}
              placeholder="reports.clientdomain.com"
              className="w-full pl-8 pr-3 py-2 border border-[#E6E8EC] bg-[#F9FAFB] rounded-xl disabled:opacity-60"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#374151] mb-1">
            Report Publish Webhook URL (SSRF-Validated)
          </label>
          <input
            type="url"
            disabled={!isSuperAdmin}
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="https://hooks.slack.com/services/..."
            className="w-full px-3 py-2 border border-[#E6E8EC] bg-[#F9FAFB] rounded-xl disabled:opacity-60"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#374151] mb-1">
            Digest Email Recipient (Optional)
          </label>
          <input
            type="email"
            disabled={!isSuperAdmin}
            value={emailTo}
            onChange={(e) => setEmailTo(e.target.value)}
            placeholder="client-ops@agency.com"
            className="w-full px-3 py-2 border border-[#E6E8EC] bg-[#F9FAFB] rounded-xl disabled:opacity-60"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-4">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isSuperAdmin}
              checked={notifyPublish}
              onChange={(e) => setNotifyPublish(e.target.checked)}
            />
            <span>Notify on report publish</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isSuperAdmin}
              checked={notifyRegression}
              onChange={(e) => setNotifyRegression(e.target.checked)}
            />
            <span>Notify on crawl regressions</span>
          </label>
        </div>

        {isSuperAdmin && (
          <div className="md:col-span-2 flex justify-end pt-1">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Portal & Alert Settings'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
