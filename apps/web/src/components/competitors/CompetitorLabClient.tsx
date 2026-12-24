'use client';

import { RankTrackingPanel, kdStyle } from './RankTrackingPanel';
import { LocalGridPanel, type LocalGridScanView } from './LocalGridPanel';
import type { RankTrackingData } from '@/lib/rank-tracking';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Database,
  DollarSign,
  Globe,
  Plus,
  RefreshCw,
  Search,
  Zap,
  Trash2,
} from 'lucide-react';
import { ProjectHeader } from '@/components/shell/ProjectHeader';
import { AppShell } from '@/components/shell/AppShell';
import { Select } from '@/components/ui/Select';
import type { AppRole } from '@seo/db/schema';
import { stableNumber } from '@/lib/stable-format';
import {
  KeywordDiscoveryPanel,
  type GscSeedQuery,
  type SavedKeywordCluster,
} from './KeywordDiscoveryPanel';

export interface CompetitorLabProps {
  rankTracking?: RankTrackingData;
  gridScans?: LocalGridScanView[];
  /** Server-side limit on active competitors (see lib/limits.ts). */
  maxCompetitors?: number;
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
    targetLanguage: string;
  };
  competitors: Array<{
    id: string;
    competitorDomain: string;
    normalizedDomain: string;
  }>;
  cachedStatuses: Record<
    string,
    { keywordGapCached: boolean; backlinkGapCached: boolean }
  >;
  budget: {
    budgetMicroUsd: number;
    spentMicroUsd: number;
    remainingMicroUsd: number;
  };
  dataForSeoEnv: string;
  estimatedCostsMicroUsd: Record<string, number>;
  initialClusters?: SavedKeywordCluster[];
  gscTopQueries?: GscSeedQuery[];
}

type LookupMode =
  | 'keyword_intersection'
  | 'backlink_intersection'
  | 'ranked_keywords'
  | 'keyword_suggestions';

interface WaterfallApiResponse {
  cacheHit: boolean;
  provider: string;
  sandbox: boolean;
  estimatedCostMicroUsd: number;
  fetchedAt: string;
  expiresAt: string;
  data: Array<Record<string, unknown>>;
}

export function CompetitorLabClient({
  user,
  organization,
  project,
  competitors,
  cachedStatuses,
  budget,
  dataForSeoEnv,
  estimatedCostsMicroUsd,
  initialClusters = [],
  gscTopQueries = [],
  maxCompetitors = 20,
  rankTracking,
  gridScans = [],
}: CompetitorLabProps) {
  const router = useRouter();
  const accent = '#E85D3F';

  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<LookupMode>('keyword_intersection');
  const [selectedCompetitor, setSelectedCompetitor] = useState(
    competitors[0]?.normalizedDomain ?? ''
  );
  const [seedKeyword, setSeedKeyword] = useState('');
  const [forceRefresh, setForceRefresh] = useState(false);
  const [newCompetitor, setNewCompetitor] = useState('');

  const [loading, setLoading] = useState(false);
  const [serpLoading, setSerpLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [result, setResult] = useState<WaterfallApiResponse | null>(null);
  const [trackedSet, setTrackedSet] = useState<Set<string>>(new Set());

  const isSuperAdmin = user.role === 'agency_super_admin';

  const isLikelyCached = useMemo(() => {
    if (forceRefresh) return false;
    if (!selectedCompetitor) return false;
    const st = cachedStatuses[selectedCompetitor];
    if (!st) return false;
    if (mode === 'keyword_intersection') return st.keywordGapCached;
    if (mode === 'backlink_intersection') return st.backlinkGapCached;
    return false;
  }, [cachedStatuses, forceRefresh, mode, selectedCompetitor]);

  const estimatedCallMicroUsd = useMemo(() => {
    if (isLikelyCached) return 0;
    if (mode === 'keyword_intersection') {
      return estimatedCostsMicroUsd.dataforseo_labs_domain_intersection ?? 10_000;
    }
    if (mode === 'backlink_intersection') {
      return estimatedCostsMicroUsd.dataforseo_backlinks_intersection ?? 20_000;
    }
    if (mode === 'ranked_keywords') {
      return estimatedCostsMicroUsd.dataforseo_labs_ranked_keywords ?? 10_000;
    }
    return estimatedCostsMicroUsd.dataforseo_labs_keyword_suggestions ?? 10_000;
  }, [estimatedCostsMicroUsd, isLikelyCached, mode]);

  async function handleRunLookup(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);

    try {
      const res = await fetch(`/api/agency/projects/${project.id}/competitor-gap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          ...(mode !== 'keyword_suggestions' && selectedCompetitor
            ? { competitorDomain: selectedCompetitor }
            : {}),
          ...(mode === 'keyword_suggestions' ? { seedKeyword } : {}),
          limit: 100,
          forceRefresh: isSuperAdmin ? forceRefresh : false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? `Request failed (${res.status})`);
      } else {
        setResult(json as WaterfallApiResponse);
        router.refresh();
      }
    } catch {
      setErrorMsg('Failed to execute competitor lookup.');
    } finally {
      setLoading(false);
    }
  }

  async function handleAddCompetitor(e: React.FormEvent) {
    e.preventDefault();
    if (!newCompetitor.trim()) return;
    setErrorMsg(null);
    const res = await fetch(`/api/agency/projects/${project.id}/competitors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ competitorDomain: newCompetitor }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error ?? 'Failed to add competitor');
    } else {
      setNewCompetitor('');
      if (json.competitor?.normalizedDomain) {
        setSelectedCompetitor(json.competitor.normalizedDomain);
      }
      router.refresh();
    }
  }

  async function handleTrackKeyword(keyword: string) {
    const res = await fetch(`/api/agency/projects/${project.id}/keywords`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyword,
        country: project.targetCountry,
        language: project.targetLanguage,
        maxDepth: 20,
        trackFrequency: 'weekly',
      }),
    });
    if (res.ok) {
      setTrackedSet((prev) => new Set(prev).add(keyword));
    }
  }

  const [kdMap, setKdMap] = useState<Record<string, number | null>>({});
  const [kdLoading, setKdLoading] = useState<string | null>(null);

  async function checkDifficulty(keyword: string) {
    setKdLoading(keyword);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/keyword-difficulty`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords: [keyword] }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Could not check difficulty');
        return;
      }
      const r = json.results?.[keyword.toLowerCase()];
      setKdMap((m) => ({ ...m, [keyword]: r ? r.score : null }));
    } finally {
      setKdLoading(null);
    }
  }

  async function handleRemoveCompetitor(competitorId: string, domain: string) {
    if (!window.confirm(`Stop tracking ${domain} as a competitor?`)) return;
    setStatusMsg(null);
    setErrorMsg(null);
    const res = await fetch(`/api/agency/projects/${project.id}/competitors`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: competitorId }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setErrorMsg(json.error ?? 'Could not remove competitor');
      return;
    }
    setStatusMsg(`Removed ${domain}.`);
    router.refresh();
  }

  async function handleTriggerSerpCheck() {
    setSerpLoading(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/agency/projects/${project.id}/serp-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? 'Failed to queue SERP check');
      } else {
        setStatusMsg(
          `Queued priority rank check (Job #${json.jobId}).`
        );
      }
    } finally {
      setSerpLoading(false);
    }
  }

  const filteredRows = useMemo(() => {
    // Only list-shaped results can be shown as rows; anything else shows the empty state.
    const rows = Array.isArray(result?.data) ? result.data : [];
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) =>
      JSON.stringify(row).toLowerCase().includes(q)
    );
  }, [result, search]);

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor={accent}
      user={user}
      activeOrgId={organization.id}
      searchQuery={search}
      onSearchChange={setSearch}
    >
      {/* Breadcrumb & Sub-Navigation */}
      <ProjectHeader
        projectId={project.id}
        projectName={project.name}
        domain={project.domain}
        title="Keywords & Competitors"
        description="Keyword discovery, topic clusters and competitor gaps."
      />

      {/* Top KPI Strip */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl px-5 py-4 mb-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Remaining Monthly Budget
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold whitespace-nowrap">
              ${(budget.remainingMicroUsd / 1_000_000).toFixed(2)}
            </span>
            <span className="text-[11px] text-[#6B7280] whitespace-nowrap">
              / ${(budget.budgetMicroUsd / 1_000_000).toFixed(2)}
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Estimated Next Call
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold whitespace-nowrap">
              ${(estimatedCallMicroUsd / 1_000_000).toFixed(3)}
            </span>
            <span
              className={`text-[11px] px-2 py-0.5 rounded-full whitespace-nowrap ${
                isLikelyCached
                  ? 'bg-[#ECFDF5] text-[#059669]'
                  : 'bg-[#FFF4ED] text-[#C2410C]'
              }`}
            >
              {isLikelyCached ? 'Cached' : 'Live / Sandbox'}
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            DataForSEO Mode
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            <span className="text-xl font-semibold uppercase whitespace-nowrap">
              {dataForSeoEnv}
            </span>
            <span className="text-[11px] text-[#6B7280] whitespace-nowrap">
              Standard Queue
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Active Competitors
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold whitespace-nowrap">
              {competitors.length}
            </span>
            <span className="text-[11px] text-[#6B7280] whitespace-nowrap">
              / {maxCompetitors} max
            </span>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-white border border-[#E6E8EC] text-xs text-[#374151]">
          {statusMsg}
        </div>
      )}

      {rankTracking && (
        <RankTrackingPanel
          projectId={project.id}
          defaultCountry={project.targetCountry}
          defaultLanguage={project.targetLanguage}
          data={rankTracking}
        />
      )}

      <LocalGridPanel projectId={project.id} projectName={project.name} scans={gridScans} />

      {/* Main 2-Column Bento Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 space-y-5">
          {/* Phase 2A: $0 Keyword Discovery & AI Topic Clustering Engine */}
          <KeywordDiscoveryPanel
            projectId={project.id}
            projectDomain={project.normalizedDomain}
            isSuperAdmin={isSuperAdmin}
            initialClusters={initialClusters}
            gscTopQueries={gscTopQueries}
            trackedSet={trackedSet}
            onTrackKeyword={handleTrackKeyword}
          />

          {/* Waterfall Lookup Runner Card */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'keyword_intersection', label: 'Keyword Gap' },
                    { id: 'backlink_intersection', label: 'Backlink Gap' },
                    { id: 'ranked_keywords', label: 'Ranked Keywords' },
                    { id: 'keyword_suggestions', label: 'Keyword Ideas' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      mode === m.id
                        ? 'bg-[#F3F4F6] text-[#111827]'
                        : 'text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <span className="inline-flex items-center gap-1 text-[11px] text-[#6B7280]">
                <DollarSign className="w-3.5 h-3.5 text-[#E85D3F]" />
                30-Day Global Cache Protected
              </span>
            </div>

            <form onSubmit={handleRunLookup} className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                {mode === 'keyword_suggestions' ? (
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      required
                      value={seedKeyword}
                      onChange={(e) => setSeedKeyword(e.target.value)}
                      placeholder="Enter a seed keyword, e.g. truck trailer parts"
                      className="w-full pl-9 pr-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
                    />
                  </div>
                ) : mode === 'ranked_keywords' ? (
                  <Select
                    ariaLabel="Select Target Domain"
                    value={selectedCompetitor}
                    onChange={setSelectedCompetitor}
                    options={[
                      { value: '', label: `${project.normalizedDomain} (Client Domain)` },
                      ...competitors.map((c) => ({
                        value: c.normalizedDomain,
                        label: `${c.normalizedDomain} (Competitor)`,
                      })),
                    ]}
                    className="flex-1 min-w-[220px]"
                  />
                ) : (
                  <Select
                    ariaLabel="Select Competitor"
                    value={selectedCompetitor}
                    onChange={setSelectedCompetitor}
                    options={
                      competitors.length === 0
                        ? [{ value: '', label: 'Add a competitor domain first →' }]
                        : competitors.map((c) => ({
                            value: c.normalizedDomain,
                            label: c.normalizedDomain,
                          }))
                    }
                    className="flex-1 min-w-[220px]"
                  />
                )}

                {isSuperAdmin && (
                  <label className="inline-flex items-center gap-2 text-xs text-[#374151] cursor-pointer px-2">
                    <input
                      type="checkbox"
                      checked={forceRefresh}
                      onChange={(e) => setForceRefresh(e.target.checked)}
                    />
                    <span>Force Refresh (Admin)</span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={
                    loading ||
                    (mode === 'keyword_suggestions' && !seedKeyword.trim()) ||
                    ((mode === 'keyword_intersection' ||
                      mode === 'backlink_intersection') &&
                      !selectedCompetitor)
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>
                    {loading
                      ? 'Running Waterfall...'
                      : isLikelyCached
                        ? 'Load Cached'
                        : 'Run Lookup'}
                  </span>
                </button>
              </div>
            </form>

            {/* Results Area */}
            {result && (
              <div className="mt-5 pt-4 border-t border-[#E6E8EC]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`px-2 py-0.5 rounded-full font-medium ${
                        result.cacheHit
                          ? 'bg-[#ECFDF5] text-[#059669]'
                          : 'bg-[#FFF4ED] text-[#C2410C]'
                      }`}
                    >
                      {result.cacheHit
                        ? 'Cached · $0.00'
                        : `Fresh (${result.provider}${result.sandbox ? ' Sandbox' : ''})`}
                    </span>
                    <span className="text-[#6B7280] tabular-nums">
                      Cost: ${(result.estimatedCostMicroUsd / 1_000_000).toFixed(4)}
                    </span>
                  </div>
                  <span className="text-[11px] text-[#6B7280] tabular-nums">
                    Expires {result.expiresAt.slice(0, 10)}
                  </span>
                </div>

                {filteredRows.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#6B7280]">
                    No rows returned for this lookup.
                  </div>
                ) : mode === 'backlink_intersection' ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
                          <th className="py-2 font-medium">Referring Domain</th>
                          <th className="py-2 font-medium">Domain Rank</th>
                          <th className="py-2 font-medium">Backlinks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F3F4F6] tabular-nums">
                        {filteredRows.map((row, idx) => (
                          <tr key={idx}>
                            <td className="py-2 font-medium">
                              {String(row.referringDomain ?? '')}
                            </td>
                            <td className="py-2">
                              {String(row.domainRank ?? '—')}
                            </td>
                            <td className="py-2">
                              {String(row.backlinksCount ?? 0)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
                          <th className="py-2 font-medium">Keyword</th>
                          <th className="py-2 font-medium">Volume</th>
                          <th className="py-2 font-medium">KD</th>
                          {mode === 'keyword_intersection' && (
                            <>
                              <th className="py-2 font-medium">Client Pos</th>
                              <th className="py-2 font-medium">Comp Pos</th>
                            </>
                          )}
                          <th className="py-2 font-medium text-right">Track</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F3F4F6] tabular-nums">
                        {filteredRows.map((row, idx) => {
                          const kw = String(row.keyword ?? '');
                          const isTracked = trackedSet.has(kw);
                          return (
                            <tr key={`${kw}-${idx}`}>
                              <td className="py-2 font-medium">{kw}</td>
                              <td className="py-2">
                                {row.searchVolume !== null &&
                                row.searchVolume !== undefined
                                  ? stableNumber(Number(row.searchVolume))
                                  : '—'}
                              </td>
                              <td className="py-2">
                                {row.keywordDifficulty !== null &&
                                row.keywordDifficulty !== undefined ? (
                                  String(row.keywordDifficulty)
                                ) : kdMap[kw] !== undefined ? (
                                  kdMap[kw] === null ? (
                                    '—'
                                  ) : (
                                    <span
                                      className="inline-block px-1.5 py-0.5 rounded-md text-[11px] font-medium"
                                      style={kdStyle(kdMap[kw]!)}
                                    >
                                      {kdMap[kw]}
                                    </span>
                                  )
                                ) : (
                                  <button
                                    type="button"
                                    disabled={kdLoading === kw}
                                    onClick={() => void checkDifficulty(kw)}
                                    className="text-[11px] text-[#4F7CAC] hover:underline cursor-pointer disabled:opacity-50"
                                  >
                                    {kdLoading === kw ? '…' : 'Check'}
                                  </button>
                                )}
                              </td>
                              {mode === 'keyword_intersection' && (
                                <>
                                  <td className="py-2">
                                    {row.clientPosition !== null &&
                                    row.clientPosition !== undefined
                                      ? `#${row.clientPosition}`
                                      : '—'}
                                  </td>
                                  <td className="py-2 text-[#E85D3F] font-medium">
                                    {row.competitorPosition !== null &&
                                    row.competitorPosition !== undefined
                                      ? `#${row.competitorPosition}`
                                      : '—'}
                                  </td>
                                </>
                              )}
                              <td className="py-2 text-right">
                                <button
                                  type="button"
                                  disabled={isTracked}
                                  onClick={() => handleTrackKeyword(kw)}
                                  className="px-2.5 py-1 rounded-lg border border-[#E6E8EC] text-[11px] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer"
                                >
                                  {isTracked ? 'Tracked' : '+ Track'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Rail: Competitors & SERP Queue Trigger */}
        <div className="xl:col-span-4 space-y-5">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <Globe className="w-4 h-4 text-[#4F7CAC]" />
              <h2 className="text-sm font-semibold text-[#111827]">
                Competitors
              </h2>
            </div>

            <form onSubmit={handleAddCompetitor} className="flex gap-2 mb-3">
              <input
                type="text"
                value={newCompetitor}
                onChange={(e) => setNewCompetitor(e.target.value)}
                placeholder="competitor.com"
                className="flex-1 px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>

            <ul className="space-y-1.5 text-xs">
              {competitors.map((c) => {
                const status = cachedStatuses[c.normalizedDomain];
                return (
                  <li
                    key={c.id}
                    className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#F9FAFB]"
                  >
                    <span className="font-medium truncate">
                      {c.normalizedDomain}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-[#E6E8EC] text-[#6B7280]">
                        {status?.keywordGapCached ? 'KW Cached' : 'Uncached'}
                      </span>
                      <button
                        type="button"
                        title={`Stop tracking ${c.normalizedDomain}`}
                        onClick={() => void handleRemoveCompetitor(c.id, c.normalizedDomain)}
                        className="p-1 rounded-md text-[#9CA3AF] hover:text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-2">
              <Database className="w-4 h-4 text-[#E85D3F]" />
              <h2 className="text-sm font-semibold text-[#111827]">
                Rank check
              </h2>
            </div>
            <p className="text-xs text-[#6B7280] leading-relaxed mb-3">
              Checks due tracked keywords (Top 20 depth) using cached free
              engines first with automatic fallback to standard queue.
            </p>
            <button
              type="button"
              disabled={serpLoading}
              onClick={handleTriggerSerpCheck}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${serpLoading ? 'animate-spin' : ''}`}
              />
              <span>
                {serpLoading ? 'Queueing SERP Check...' : 'Run SERP Check Now'}
              </span>
            </button>
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-2">
              <Database className="w-4 h-4 text-[#4F7CAC]" />
              <h2 className="text-sm font-semibold text-[#111827]">
                Shared 30-day cache
              </h2>
            </div>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              Keyword & competitor gap lookups are hashed and shared across
              organizations for 30 days so repeated queries cost $0.
            </p>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
