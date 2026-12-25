'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Loader2,
  Mail,
  Search,
} from 'lucide-react';
import { ProjectHeader } from '@/components/shell/ProjectHeader';
import { AppShell } from '@/components/shell/AppShell';
import { Select } from '@/components/ui/Select';
import type { AppRole } from '@seo/db/schema';
import type { BacklinkIntelView } from '@/lib/backlink-intel';
import { stableNumber } from '@/lib/stable-format';
import { BacklinkIntelPanel } from './BacklinkIntelPanel';

export interface OutreachProspectRow {
  id: string;
  competitorDomain: string;
  sourceUrl: string;
  brokenUrl: string;
  anchorText: string;
  httpStatus: number;
  recommendedReplacementUrl: string;
  outreachSubject: string;
  outreachPitch: string;
  status: 'new' | 'pitched' | 'won' | 'dismissed';
  createdAt: string;
}

interface BrokenLinkCandidate {
  sourceUrl: string;
  brokenUrl: string;
  anchorText: string;
  httpStatus: number;
  reason: string;
}

interface CommonCrawlProfile {
  normalizedDomain: string;
  crawlId: string;
  indexedUrlsSampleCount: number;
  sampleUrls: Array<{ url: string; mime: string; status: string }>;
  resourcePageCandidates: string[];
  topHostSections: Array<{ prefix: string; count: number }>;
}

interface BacklinkEngineClientProps {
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
    normalizedDomain: string;
    targetCountry: string;
  };
  competitors: Array<{ id: string; normalizedDomain: string }>;
  initialProspects: OutreachProspectRow[];
  latestBing: {
    snapshotDate: string;
    referringDomainsCount: number;
    totalLinksCount: number;
  } | null;
  authorityRows: Array<{
    normalizedDomain: string;
    openPageRank: number | null;
    referringDomainsCount: number | null;
  }>;
  intelView: BacklinkIntelView;
}

const STATUS_BADGE: Record<OutreachProspectRow['status'], string> = {
  new: 'bg-[#EFF6FF] text-[#1D4ED8]',
  pitched: 'bg-[#FFF4ED] text-[#C2410C]',
  won: 'bg-[#ECFDF5] text-[#059669]',
  dismissed: 'bg-[#F3F4F6] text-[#6B7280]',
};

export function BacklinkEngineClient({
  user,
  organization,
  project,
  competitors,
  initialProspects,
  latestBing,
  authorityRows,
  intelView,
}: BacklinkEngineClientProps) {
  const isSuperAdmin = user.role === 'agency_super_admin';
  const [selectedDomain, setSelectedDomain] = useState(
    competitors[0]?.normalizedDomain ?? project.normalizedDomain
  );
  const [scanDomain, setScanDomain] = useState(
    competitors[0]?.normalizedDomain ?? ''
  );
  const [forceRefresh, setForceRefresh] = useState(false);

  const [footprintLoading, setFootprintLoading] = useState(false);
  const [footprint, setFootprint] = useState<CommonCrawlProfile | null>(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [brokenCandidates, setBrokenCandidates] = useState<BrokenLinkCandidate[]>([]);
  const [outreachLoading, setOutreachLoading] = useState(false);
  const [prospects, setProspects] = useState<OutreachProspectRow[]>(initialProspects);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleRunFootprint(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedDomain.trim()) return;
    setFootprintLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/backlinks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'free_domain_audit',
          targetDomain: selectedDomain,
          forceRefresh: isSuperAdmin ? forceRefresh : false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Common Crawl footprint lookup failed');
        return;
      }
      setFootprint(json.data as CommonCrawlProfile);
      setStatusMsg(
        `Common Crawl footprint ready (${json.cacheHit ? 'Cache Hit' : json.provider}) · Cost: $0.00`
      );
    } finally {
      setFootprintLoading(false);
    }
  }

  async function handleScanBrokenLinks(e: React.FormEvent) {
    e.preventDefault();
    if (!scanDomain.trim()) return;
    setScanLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/backlinks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'scan_broken_links',
          competitorDomain: scanDomain,
          maxPages: 5,
          forceRefresh: isSuperAdmin ? forceRefresh : false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Broken link scan failed');
        return;
      }
      const list = (json.data ?? []) as BrokenLinkCandidate[];
      setBrokenCandidates(list);
      setStatusMsg(
        `Found ${list.length} dead outbound link prospect${list.length === 1 ? '' : 's'} at $0.00 cost.`
      );
    } finally {
      setScanLoading(false);
    }
  }

  async function handleGenerateOutreach() {
    if (brokenCandidates.length === 0 || !scanDomain.trim()) return;
    setOutreachLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/backlinks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_outreach',
          competitorDomain: scanDomain,
          brokenLinks: brokenCandidates.slice(0, 10),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Failed to draft outreach pitches');
        return;
      }
      if (Array.isArray(json.prospects)) {
        setProspects((prev) => {
          const seen = new Set(json.prospects.map((p: OutreachProspectRow) => p.id));
          return [...json.prospects, ...prev.filter((p) => !seen.has(p.id))];
        });
      }
      setStatusMsg(
        `Saved ${json.prospects?.length ?? 0} outreach pitches via ${json.modelUsed ?? 'fast AI'}.`
      );
    } finally {
      setOutreachLoading(false);
    }
  }

  async function handleStatusChange(
    id: string,
    status: OutreachProspectRow['status']
  ) {
    const res = await fetch(`/api/agency/projects/${project.id}/backlinks`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    if (res.ok) {
      setProspects((prev) =>
        prev.map((p) => (p.id === id ? { ...p, status } : p))
      );
    }
  }

  async function handleCopyPitch(p: OutreachProspectRow) {
    await navigator.clipboard.writeText(
      `Subject: ${p.outreachSubject}\n\n${p.outreachPitch}`
    );
    setCopiedId(p.id);
    setTimeout(() => setCopiedId(null), 1500);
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
      <ProjectHeader
        projectId={project.id}
        projectName={project.name}
        domain={project.domain}
        title="Backlinks"
        description="Your link profile, new and lost links, competitor comparison and outreach targets."
        actions={
          <a
            href={`/api/agency/projects/${project.id}/backlink-intel/export-docx`}
            download
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#4361EE] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3651D4] transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export Playbook (.docx)
          </a>
        }
      />

      <BacklinkIntelPanel
        projectId={project.id}
        clientDomain={project.normalizedDomain}
        competitorCount={competitors.length}
        initialView={intelView}
        isSuperAdmin={isSuperAdmin}
      />

      <h2 className="text-xs font-semibold text-[#6B7280] uppercase tracking-wide mb-3">Free link tools</h2>

      {/* Authority Summary Strip */}
      <div className="stat-strip bg-white border border-[#E6E8EC] rounded-2xl px-5 py-4 mb-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <div className="text-[11px] text-[#6B7280]">Bing Referring Domains</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {latestBing ? stableNumber(latestBing.referringDomainsCount) : 'Not synced'}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280]">Tracked Domains With Authority Data</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {authorityRows.length}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280]">Saved Broken-Link Outreach Pitches</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {prospects.length}
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Referring domains (Common Crawl) + Competitor Broken Link Scanner */}
        <div className="xl:col-span-7 space-y-5">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#E6E8EC]">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#4361EE]" />
                <h2 className="text-sm font-semibold text-[#111827]">
                  Referring domains (Common Crawl)
                </h2>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
                Public CDX Index
              </span>
            </div>

            <form onSubmit={handleRunFootprint} className="mt-4 flex flex-wrap gap-2.5 items-center">
              <input
                type="text"
                value={selectedDomain}
                onChange={(e) => setSelectedDomain(e.target.value)}
                placeholder="domain.com"
                className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
              />
              {isSuperAdmin && (
                <label className="inline-flex items-center gap-1.5 text-xs text-[#374151] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={forceRefresh}
                    onChange={(e) => setForceRefresh(e.target.checked)}
                  />
                  <span>Force Refresh</span>
                </label>
              )}
              <button
                type="submit"
                disabled={footprintLoading || !selectedDomain.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {footprintLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                <span>Inspect Footprint</span>
              </button>
            </form>

            {footprint && (
              <div className="mt-4 pt-4 border-t border-[#E6E8EC] space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[#4B5563]">
                  <span>
                    Archive: <strong>{footprint.crawlId}</strong>
                  </span>
                  <span className="tabular-nums">
                    Sampled URLs: <strong>{footprint.indexedUrlsSampleCount}</strong>
                  </span>
                </div>

                {footprint.topHostSections.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {footprint.topHostSections.map((sec) => (
                      <span
                        key={sec.prefix}
                        className="px-2.5 py-1 rounded-full bg-[#F3F4F6] text-[11px] text-[#374151] tabular-nums"
                      >
                        {sec.prefix} ({sec.count})
                      </span>
                    ))}
                  </div>
                )}

                {footprint.resourcePageCandidates.length > 0 && (
                  <div>
                    <div className="text-[11px] font-medium text-[#6B7280] mb-1">
                      Top Resource / Blog Pages for Link Analysis:
                    </div>
                    <ul className="space-y-1">
                      {footprint.resourcePageCandidates.slice(0, 5).map((u) => (
                        <li key={u} className="truncate text-[11px] text-[#2563EB]">
                          {u}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#E6E8EC]">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#4361EE]" />
                <h2 className="text-sm font-semibold text-[#111827]">
                  Broken-link prospects
                </h2>
              </div>
              <span className="text-[11px] text-[#6B7280]">14d Cached</span>
            </div>

            <form onSubmit={handleScanBrokenLinks} className="mt-4 flex flex-wrap gap-2.5 items-center">
              <input
                type="text"
                value={scanDomain}
                onChange={(e) => setScanDomain(e.target.value)}
                placeholder="competitor.com"
                className="flex-1 min-w-[200px] px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
              />
              <button
                type="submit"
                disabled={scanLoading || !scanDomain.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                {scanLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                <span>Scan Broken Links</span>
              </button>
            </form>

            {brokenCandidates.length > 0 && (
              <div className="mt-4 pt-4 border-t border-[#E6E8EC]">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-xs font-medium text-[#111827]">
                    {brokenCandidates.length} Broken Outbound Citation
                    {brokenCandidates.length === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    disabled={outreachLoading}
                    onClick={handleGenerateOutreach}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111827] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    {outreachLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Mail className="w-3.5 h-3.5" />
                    )}
                    <span>Draft Outreach Pitches</span>
                  </button>
                </div>

                <div className="space-y-2.5 text-xs">
                  {brokenCandidates.map((c, idx) => (
                    <div
                      key={`${c.sourceUrl}-${c.brokenUrl}-${idx}`}
                      className="p-3 rounded-xl bg-[#F9FAFB] border border-[#E6E8EC] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[#111827] truncate">
                          Anchor: &ldquo;{c.anchorText || '(no text)'}&rdquo;
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#FEF2F2] text-[#B91C1C] text-[10px] font-medium shrink-0">
                          {c.reason}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#6B7280] truncate">
                        Source: {c.sourceUrl}
                      </div>
                      <div className="text-[11px] text-[#B91C1C] truncate">
                        Dead URL: {c.brokenUrl}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Saved AI Outreach CRM */}
        <div className="xl:col-span-5 bg-white border border-[#E6E8EC] rounded-2xl p-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#E6E8EC]">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#4361EE]" />
              <h2 className="text-sm font-semibold text-[#111827]">
                Outreach pipeline ({prospects.length})
              </h2>
            </div>
          </div>

          {prospects.length === 0 ? (
            <div className="py-8 text-center text-xs text-[#6B7280]">
              Scan a competitor domain for dead outbound links and click{' '}
              <strong>Draft AI Outreach Pitches</strong> to build your outreach queue.
            </div>
          ) : (
            <div className="mt-4 space-y-3 max-h-[680px] overflow-y-auto pr-1">
              {prospects.map((p) => (
                <div
                  key={p.id}
                  className="p-3.5 rounded-xl border border-[#E6E8EC] bg-[#F9FAFB] space-y-2 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#111827] truncate">
                        {p.outreachSubject}
                      </div>
                      <div className="text-[11px] text-[#6B7280] truncate">
                        Target page: {p.sourceUrl}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium capitalize shrink-0 ${
                        STATUS_BADGE[p.status]
                      }`}
                    >
                      {p.status}
                    </span>
                  </div>

                  <p className="text-[11px] text-[#374151] whitespace-pre-line leading-relaxed">
                    {p.outreachPitch}
                  </p>

                  <div className="text-[11px] text-[#6B7280] truncate">
                    Pitch URL:{' '}
                    <code className="text-[#111827]">
                      {p.recommendedReplacementUrl}
                    </code>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E6E8EC]">
                    <Select
                      ariaLabel="Outreach status"
                      value={p.status}
                      onChange={(v) =>
                        void handleStatusChange(
                          p.id,
                          v as OutreachProspectRow['status']
                        )
                      }
                      options={[
                        { value: 'new', label: 'New' },
                        { value: 'pitched', label: 'Pitched' },
                        { value: 'won', label: 'Won' },
                        { value: 'dismissed', label: 'Dismissed' },
                      ]}
                      size="sm"
                      className="w-28"
                      buttonClassName="h-7 px-2 rounded-lg text-[11px]"
                    />

                    <div className="flex items-center gap-1.5">
                      <a
                        href={p.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E6E8EC] bg-white text-[11px] text-[#374151] hover:bg-[#F3F4F6]"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Source</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopyPitch(p)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E6E8EC] bg-white text-[11px] text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
                      >
                        {copiedId === p.id ? (
                          <Check className="w-3 h-3 text-[#059669]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedId === p.id ? 'Copied' : 'Copy Pitch'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
