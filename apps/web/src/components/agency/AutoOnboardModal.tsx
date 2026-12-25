'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { CountryCombobox } from '@/components/ui/CountryCombobox';

interface OnboardResult {
  project: { id: string; name: string; normalizedDomain: string };
  sitemapUrlsFound: number;
  competitorsAdded: string[];
  openPageRankChecked: number;
  auditRunId: string | null;
  lighthouseQueued: boolean;
  playbookDownloadUrl: string;
}

export function AutoOnboardModal({
  open,
  organizationId,
  organizationName,
  onClose,
  onSuccess,
}: {
  open: boolean;
  organizationId: string;
  organizationName: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [seedKeyword, setSeedKeyword] = useState('');
  const [country, setCountry] = useState('AU');
  const [newClient, setNewClient] = useState(false);
  const [runAudit, setRunAudit] = useState(true);
  const [runLighthouse, setRunLighthouse] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<OnboardResult | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/agency/projects/onboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organizationId,
          newClient,
          name: name.trim(),
          domain: domain.trim(),
          targetCountry: country,
          targetLanguage: 'en',
          seedKeyword: seedKeyword.trim() || undefined,
          discoverCompetitors: true,
          runAudit,
          runLighthouse,
        }),
      });
      const json = (await res.json()) as OnboardResult & { error?: string };
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Auto-onboarding failed.');
        return;
      }
      setResult(json);
      onSuccess();
    } catch {
      setErrorMsg('Network error during onboarding.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-[120]">
      <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-lg p-6 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[#111827] flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#4361EE]" />
              <span>Zero-Touch Client Onboarding</span>
            </h3>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Creates the project, discovers sitemap &amp; top competitors, checks OpenPageRank, and queues Audit + Mobile/Desktop Lighthouse in one pass.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#6B7280] hover:text-[#111827] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
            {errorMsg}
          </div>
        )}

        {result ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] space-y-2 text-xs text-[#065F46]">
              <div className="flex items-center gap-1.5 font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4" />
                <span>{result.project.name} onboarded</span>
              </div>
              <ul className="space-y-1 pl-1">
                <li>• Sitemap URLs indexed: <strong>{result.sitemapUrlsFound}</strong></li>
                <li>
                  • Competitors discovered:{' '}
                  <strong>
                    {result.competitorsAdded.length > 0
                      ? result.competitorsAdded.join(', ')
                      : 'None found (add on Competitors tab)'}
                  </strong>
                </li>
                <li>• OpenPageRank checked: <strong>{result.openPageRankChecked} domains</strong></li>
                <li>• Technical &amp; GEO audit: <strong>{result.auditRunId ? 'Queued' : 'Skipped'}</strong></li>
                <li>• Mobile + Desktop Lighthouse: <strong>{result.lighthouseQueued ? 'Queued' : 'Skipped'}</strong></li>
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <a
                href={result.playbookDownloadUrl}
                download
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#E6E8EC] text-xs font-medium text-[#111827] hover:bg-[#F9FAFB]"
              >
                <Download className="w-3.5 h-3.5" />
                Day-1 Playbook (.docx)
              </a>
              <Link
                href={`/agency/projects/${result.project.id}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#4361EE] text-white text-xs font-medium hover:bg-[#3651D4]"
              >
                Open Overview
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                Client / Website Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Aurex Truck Parts"
                className="w-full px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                Website Domain / URL
              </label>
              <input
                type="text"
                required
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="https://example.com.au"
                className="w-full px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                  Primary Niche Keyword (optional)
                </label>
                <input
                  type="text"
                  value={seedKeyword}
                  onChange={(e) => setSeedKeyword(e.target.value)}
                  placeholder="e.g. heavy truck parts"
                  className="w-full px-3 py-2 text-xs border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                  Target Country
                </label>
                <CountryCombobox value={country} onChange={setCountry} />
              </div>
            </div>

            <div className="space-y-1.5 pt-1 text-xs text-[#374151]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newClient}
                  onChange={(e) => setNewClient(e.target.checked)}
                />
                <span>
                  Create a separate client workspace (instead of adding to {organizationName})
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={runAudit}
                  onChange={(e) => setRunAudit(e.target.checked)}
                />
                <span>Queue initial 100-page Technical &amp; GEO site audit</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={runLighthouse}
                  onChange={(e) => setRunLighthouse(e.target.checked)}
                />
                <span>Queue Mobile + Desktop Lighthouse scans</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium rounded-xl border border-[#E6E8EC] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-xl bg-[#4361EE] text-white cursor-pointer disabled:opacity-60"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {busy ? 'Onboarding…' : 'Launch Auto-Onboard'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
