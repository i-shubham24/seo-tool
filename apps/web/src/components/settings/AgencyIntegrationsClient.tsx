'use client';

import { EmailText } from '@/components/ui/EmailText';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Plus,
  Trash2,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import {
  PortalAlertsSettingsCard,
  type PortalAlertsSettings,
} from '@/components/settings/PortalAlertsSettingsCard';
import type { AppRole } from '@seo/db/schema';

export interface AgencyIntegrationRow {
  id: string;
  provider: 'google' | 'bing';
  authType: 'oauth' | 'service_account' | 'api_key';
  accountLabel: string;
  accountEmail: string | null;
  status: 'connected' | 'expired' | 'error';
  lastVerifiedAt: string | null;
  createdAt: string;
  linkedProjectsCount: number;
}

interface AgencyIntegrationsClientProps {
  user: { name: string; email: string; role: AppRole };
  organization: {
    id: string;
    name: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  initialIntegrations: AgencyIntegrationRow[];
  connectedBanner?: string | null;
  initialAlertSettings?: PortalAlertsSettings;
}

const STATUS_BADGES: Record<string, string> = {
  connected: 'bg-[#ECFDF5] text-[#059669]',
  expired: 'bg-[#FEF2F2] text-[#B91C1C]',
  error: 'bg-[#FFF4ED] text-[#C2410C]',
};

export function AgencyIntegrationsClient({
  user,
  organization,
  initialIntegrations,
  connectedBanner,
  initialAlertSettings = {
    customPortalDomain: null,
    digestWebhookUrl: null,
    digestEmailTo: null,
    notifyOnReportPublish: true,
    notifyOnCriticalRegression: true,
  },
}: AgencyIntegrationsClientProps) {
  const router = useRouter();
  const isSuperAdmin = user.role === 'agency_super_admin';

  const [integrations, setIntegrations] =
    useState<AgencyIntegrationRow[]>(initialIntegrations);
  const [oauthLabel, setOauthLabel] = useState('Agency Main Google');
  const [showSaModal, setShowSaModal] = useState(false);
  const [saLabel, setSaLabel] = useState('Agency Google Service Account');
  const [saJsonText, setSaJsonText] = useState('');
  const [saSubmitting, setSaSubmitting] = useState(false);

  const [bingLabel, setBingLabel] = useState('Agency Bing Webmaster Key');
  const [bingKey, setBingKey] = useState('');
  const [bingSubmitting, setBingSubmitting] = useState(false);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedEmailId, setCopiedEmailId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(
    connectedBanner ? `Connected shared ${connectedBanner} integration.` : null
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const googleList = integrations.filter((i) => i.provider === 'google');
  const bingList = integrations.filter((i) => i.provider === 'bing');

  async function refreshList() {
    const res = await fetch('/api/agency/integrations');
    if (res.ok) {
      const json = (await res.json()) as { integrations: AgencyIntegrationRow[] };
      setIntegrations(json.integrations);
    }
    router.refresh();
  }

  async function handleSaveServiceAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setSaSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/agency/integrations/google/service-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountLabel: saLabel.trim(),
          serviceAccountJson: saJsonText.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMessage(json.error ?? 'Failed to add Service Account');
        return;
      }
      setShowSaModal(false);
      setSaJsonText('');
      setStatusMessage(
        `Added encrypted Service Account (${json.integration?.accountEmail ?? 'Google'}).`
      );
      await refreshList();
    } finally {
      setSaSubmitting(false);
    }
  }

  async function handleSaveBingKey(e: React.FormEvent) {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setBingSubmitting(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/agency/integrations/bing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountLabel: bingLabel.trim(),
          apiKey: bingKey.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMessage(json.error ?? 'Failed to save Bing API key');
        return;
      }
      setBingKey('');
      setStatusMessage('Saved shared Bing Webmaster API key.');
      await refreshList();
    } finally {
      setBingSubmitting(false);
    }
  }

  async function handleDisconnect(id: string) {
    if (!isSuperAdmin) return;
    setDeletingId(id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/agency/integrations/${id}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMessage(json.error ?? 'Failed to remove shared integration');
        return;
      }
      setStatusMessage(
        'Disconnected shared credential; referencing projects were unbound cleanly.'
      );
      await refreshList();
    } finally {
      setDeletingId(null);
    }
  }

  async function copyEmail(id: string, email: string) {
    await navigator.clipboard.writeText(email);
    setCopiedEmailId(id);
    setTimeout(() => setCopiedEmailId(null), 1800);
  }

  async function handleSaFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setSaJsonText(text);
  }

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor="#4361EE"
      user={user}
      activeOrgId={organization.id}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/agency"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Projects
          </Link>
          <div>
            <h1 className="text-[22px] sm:text-2xl font-bold uppercase tracking-tight text-[#111827] leading-tight">
              Integrations
            </h1>
            <p className="text-xs text-[#6B7280]">
              Connect Google and Bing once for all agency projects (AES-256-GCM encrypted, zero client visibility)
            </p>
          </div>
        </div>

        {!isSuperAdmin && (
          <span className="px-3 py-1.5 rounded-xl bg-[#F3F4F6] text-xs font-medium text-[#4B5563]">
            Read-Only View (Super Admin required to connect/disconnect)
          </span>
        )}
      </div>

      {statusMessage && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
          {errorMessage}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Shared Google Connections */}
        <div className="xl:col-span-7 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E6E8EC]">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">
                Google Search Console &amp; GA4
              </h2>
              <p className="text-[11px] text-[#6B7280] mt-0.5">
                Internal agency use — keep Google Auth Platform set to Internal or In production to avoid 7-day token expiry.
              </p>
            </div>

            {isSuperAdmin && (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/agency/integrations/google/agency-connect?label=${encodeURIComponent(
                    oauthLabel
                  )}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4361EE] text-white text-xs font-medium"
                >
                  <span>Connect Google OAuth</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setShowSaModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E6E8EC] bg-white text-xs font-medium text-[#111827] hover:bg-[#F9FAFB] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Service Account JSON</span>
                </button>
              </div>
            )}
          </div>

          {isSuperAdmin && (
            <div className="flex items-center gap-2">
              <label className="text-[11px] text-[#6B7280] shrink-0">
                OAuth Label:
              </label>
              <input
                type="text"
                value={oauthLabel}
                onChange={(e) => setOauthLabel(e.target.value)}
                className="px-2.5 py-1 text-xs border border-[#E6E8EC] rounded-lg w-56"
              />
            </div>
          )}

          {googleList.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#6B7280]">
              No shared Google credentials configured yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {googleList.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[#111827]">
                        {item.accountLabel}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E6E8EC] text-[#374151] uppercase">
                        {item.authType.replace('_', ' ')}
                      </span>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                          STATUS_BADGES[item.status] ?? 'bg-[#F3F4F6] text-[#374151]'
                        }`}
                      >
                        {item.status}
                      </span>
                      <span className="text-[11px] text-[#6B7280] tabular-nums">
                        {item.linkedProjectsCount} linked project(s)
                      </span>
                    </div>

                    {item.accountEmail && (
                      <div className="flex items-center gap-2 text-[11px] text-[#4B5563]">
                        <span className="font-mono truncate max-w-[320px]">
                          <EmailText email={item.accountEmail} />
                        </span>
                        <button
                          type="button"
                          onClick={() => copyEmail(item.id, item.accountEmail!)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#E6E8EC] bg-white text-[10px] hover:bg-[#F9FAFB] cursor-pointer"
                        >
                          {copiedEmailId === item.id ? (
                            <Check className="w-3 h-3 text-[#059669]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>
                            {copiedEmailId === item.id ? 'Copied' : 'Copy email'}
                          </span>
                        </button>
                      </div>
                    )}

                    {item.authType === 'service_account' && (
                      <div className="text-[10px] text-[#6B7280]">
                        Invite this service account email as Restricted/Viewer inside client GSC &amp; GA4 properties.
                      </div>
                    )}

                    {item.status === 'expired' && (
                      <div className="flex items-center gap-1 text-[11px] text-[#B91C1C]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Token expired or revoked — reconnect Google OAuth.</span>
                      </div>
                    )}
                  </div>

                  {isSuperAdmin && (
                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => handleDisconnect(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#FECACA] bg-white text-[11px] font-medium text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bing Webmaster Tools */}
        <div className="xl:col-span-5 bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-4">
          <div className="pb-3 border-b border-[#E6E8EC] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#4361EE]" />
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">
                Bing Webmaster Tools
              </h2>
              <p className="text-[11px] text-[#6B7280]">
                Single agency-wide API key for Bing referring domain snapshots
              </p>
            </div>
          </div>

          {isSuperAdmin && (
            <form onSubmit={handleSaveBingKey} className="space-y-2.5">
              <div>
                <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                  Key Label
                </label>
                <input
                  type="text"
                  required
                  value={bingLabel}
                  onChange={(e) => setBingLabel(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                  Bing Webmaster API Key
                </label>
                <input
                  type="password"
                  required
                  value={bingKey}
                  onChange={(e) => setBingKey(e.target.value)}
                  placeholder="Enter Bing Webmaster API key"
                  className="w-full px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl"
                />
              </div>
              <button
                type="submit"
                disabled={bingSubmitting}
                className="px-4 py-2 rounded-xl bg-[#4361EE] text-white text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                {bingSubmitting ? 'Encrypting...' : 'Save Shared Bing Key'}
              </button>
            </form>
          )}

          {bingList.length === 0 ? (
            <p className="py-4 text-xs text-[#6B7280]">
              No shared Bing API key saved yet.
            </p>
          ) : (
            <div className="space-y-2 pt-2 border-t border-[#F3F4F6]">
              {bingList.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB] flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#111827]">
                        {item.accountLabel}
                      </span>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                          STATUS_BADGES[item.status] ?? 'bg-[#F3F4F6] text-[#374151]'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#6B7280] tabular-nums mt-0.5">
                      {item.linkedProjectsCount} linked project(s)
                    </div>
                  </div>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      disabled={deletingId === item.id}
                      onClick={() => handleDisconnect(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#FECACA] bg-white text-[11px] font-medium text-[#B91C1C] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Super Admin Modal: Add Service Account JSON */}
      {isSuperAdmin && showSaModal && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-lg p-6">
            <h3 className="text-base font-semibold text-[#111827] mb-1">
              Add service account
            </h3>
            <p className="text-xs text-[#6B7280] mb-4">
              Never expires every 7 days. Invite the generated <code>client_email</code> to each client&apos;s Search Console and GA4 property.
            </p>
            <form onSubmit={handleSaveServiceAccount} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Account Label
                </label>
                <input
                  type="text"
                  required
                  value={saLabel}
                  onChange={(e) => setSaLabel(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Upload <code>.json</code> keyfile (or paste below)
                </label>
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={handleSaFileUpload}
                  className="text-xs text-[#4B5563]"
                />
              </div>

              <div>
                <textarea
                  rows={7}
                  required
                  value={saJsonText}
                  onChange={(e) => setSaJsonText(e.target.value)}
                  placeholder='{"type":"service_account","client_email":"...","private_key":"-----BEGIN PRIVATE KEY-----..."}'
                  className="w-full px-3 py-2 text-xs font-mono border border-[#E6E8EC] rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSaModal(false)}
                  className="px-4 py-2 text-xs font-medium rounded-xl border border-[#E6E8EC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saSubmitting}
                  className="px-4 py-2 text-xs font-medium rounded-xl bg-[#4361EE] text-white cursor-pointer disabled:opacity-60"
                >
                  {saSubmitting ? 'Verifying & Encrypting...' : 'Verify & Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Phase 2E: White-Label Portal CNAME & Digest Webhooks */}
      <PortalAlertsSettingsCard
        isSuperAdmin={isSuperAdmin}
        initialSettings={initialAlertSettings}
      />
    </AppShell>
  );
}
