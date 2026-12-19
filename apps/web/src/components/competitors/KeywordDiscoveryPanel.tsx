'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  FolderKanban,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';

export interface DiscoveredKeywordIdea {
  keyword: string;
  normalizedKeyword: string;
  modifierType: string;
  intent: string;
  source: string;
  relevanceScore: number;
  isTracked: boolean;
  gscStats: { clicks: number; impressions: number; avgPosition: number } | null;
}

export interface SavedKeywordCluster {
  id: string;
  seedKeyword: string;
  clusterName: string;
  primaryIntent: string;
  pillarPageRecommendation: string;
  keywordsJson: Array<{
    keyword: string;
    intent: string;
    modifierType: string;
    priority: string;
    suggestedTargetUrl: string;
  }>;
  summary: string;
  modelUsed: string;
  createdAt: string;
}

export interface GscSeedQuery {
  query: string;
  clicks: number;
  impressions: number;
  avgPosition: number;
}

interface KeywordDiscoveryPanelProps {
  projectId: string;
  projectDomain: string;
  isSuperAdmin: boolean;
  initialClusters: SavedKeywordCluster[];
  gscTopQueries: GscSeedQuery[];
  trackedSet: Set<string>;
  onTrackKeyword: (keyword: string) => Promise<void>;
}

const INTENT_COLORS: Record<string, string> = {
  transactional: 'bg-[#ECFDF5] text-[#059669]',
  local: 'bg-[#EFF6FF] text-[#1D4ED8]',
  commercial_investigation: 'bg-[#FFF4ED] text-[#C2410C]',
  informational: 'bg-[#F3F4F6] text-[#374151]',
  navigational: 'bg-[#F5F3FF] text-[#6D28D9]',
  mixed: 'bg-[#F3F4F6] text-[#4B5563]',
};

export function KeywordDiscoveryPanel({
  projectId,
  projectDomain,
  isSuperAdmin,
  initialClusters,
  gscTopQueries,
  trackedSet,
  onTrackKeyword,
}: KeywordDiscoveryPanelProps) {
  const [seed, setSeed] = useState(gscTopQueries[0]?.query ?? '');
  const [includeAlphabet, setIncludeAlphabet] = useState(true);
  const [forceRefresh, setForceRefresh] = useState(false);
  const [expanding, setExpanding] = useState(false);
  const [clustering, setClustering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [ideas, setIdeas] = useState<DiscoveredKeywordIdea[]>([]);
  const [meta, setMeta] = useState<{
    cacheHit: boolean;
    provider: string;
    costUsd: number;
  } | null>(null);
  const [modifierFilter, setModifierFilter] = useState<string>('all');
  const [clusters, setClusters] = useState<SavedKeywordCluster[]>(initialClusters);

  async function runExpand(overrideSeed?: string) {
    const activeSeed = (overrideSeed ?? seed).trim();
    if (!activeSeed) return;
    if (overrideSeed) setSeed(overrideSeed);

    setExpanding(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${projectId}/keyword-discovery`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'expand',
            seedKeyword: activeSeed,
            includeAlphabet,
            maxResults: 100,
            forceRefresh: isSuperAdmin ? forceRefresh : false,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? `Expansion failed (${res.status})`);
        return;
      }
      setIdeas(json.ideas ?? []);
      setMeta({
        cacheHit: Boolean(json.cacheHit),
        provider: String(json.provider ?? 'google_suggest'),
        costUsd: Number(json.estimatedCostMicroUsd ?? 0) / 1_000_000,
      });
      setModifierFilter('all');
      setStatusMsg(
        `Discovered ${(json.ideas ?? []).length} keyword variations at $0.00 API cost.`
      );
    } catch {
      setErrorMsg('Failed to expand free keyword ideas.');
    } finally {
      setExpanding(false);
    }
  }

  async function handleClusterWithAi() {
    const candidates =
      ideas.length >= 2
        ? ideas.slice(0, 100).map((i) => ({
            keyword: i.keyword,
            modifierType: i.modifierType,
            intent: i.intent,
          }))
        : gscTopQueries.slice(0, 50).map((q) => ({
            keyword: q.query,
          }));

    const activeSeed = seed.trim() || gscTopQueries[0]?.query || projectDomain;
    if (candidates.length < 2) {
      setErrorMsg('Expand at least 2 keywords first to build AI topic clusters.');
      return;
    }

    setClustering(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${projectId}/keyword-discovery`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'cluster',
            seedKeyword: activeSeed,
            candidates,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error ?? `Clustering failed (${res.status})`);
        return;
      }
      if (Array.isArray(json.clusters)) {
        setClusters((prev) => [...json.clusters, ...prev]);
      }
      setStatusMsg(
        `Created ${json.clusters?.length ?? 0} intent-aligned topic clusters using ${json.modelUsed ?? 'fast AI'}.`
      );
    } catch {
      setErrorMsg('Failed to run AI keyword clustering.');
    } finally {
      setClustering(false);
    }
  }

  const filteredIdeas = useMemo(() => {
    if (modifierFilter === 'all') return ideas;
    return ideas.filter((i) => i.modifierType === modifierFilter);
  }, [ideas, modifierFilter]);

  const modifierCounts = useMemo(() => {
    const counts: Record<string, number> = { all: ideas.length };
    for (const item of ideas) {
      counts[item.modifierType] = (counts[item.modifierType] ?? 0) + 1;
    }
    return counts;
  }, [ideas]);

  return (
    <div className="space-y-5">
      {/* Free Keyword Explorer ($0 Engine) */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#E85D3F]" />
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">
                Free Keyword Explorer ($0 Discovery Engine)
              </h2>
              <p className="text-[11px] text-[#6B7280]">
                Google Suggest A–Z + Question/Comparison fan-out + GSC match + Zone B 30-day cache
              </p>
            </div>
          </div>
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669] font-medium whitespace-nowrap">
            $0.00 Paid Credits
          </span>
        </div>

        {/* Seed Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runExpand();
          }}
          className="mt-4 flex flex-wrap items-center gap-2.5"
        >
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              required
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              placeholder="Enter any seed keyword (e.g., dental implants, cosmetic dentistry)"
              className="w-full pl-9 pr-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
            />
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-[#374151] cursor-pointer px-2">
            <input
              type="checkbox"
              checked={includeAlphabet}
              onChange={(e) => setIncludeAlphabet(e.target.checked)}
            />
            <span>A–Z Fan-Out</span>
          </label>

          {isSuperAdmin && (
            <label className="inline-flex items-center gap-1.5 text-xs text-[#374151] cursor-pointer px-2">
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
            disabled={expanding || !seed.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E85D3F] hover:bg-[#D64E31] text-white text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {expanding ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            <span>{expanding ? 'Expanding...' : 'Discover Free Keywords'}</span>
          </button>

          <button
            type="button"
            disabled={clustering || (ideas.length < 2 && gscTopQueries.length < 2)}
            onClick={handleClusterWithAi}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {clustering ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Layers className="w-3.5 h-3.5" />
            )}
            <span>{clustering ? 'Clustering...' : 'Cluster with AI'}</span>
          </button>
        </form>

        {/* Quick GSC Seed Chips */}
        {gscTopQueries.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-[#6B7280] mr-1">GSC Top Seeds:</span>
            {gscTopQueries.slice(0, 6).map((q) => (
              <button
                key={q.query}
                type="button"
                onClick={() => void runExpand(q.query)}
                className="px-2.5 py-1 rounded-full bg-[#F9FAFB] hover:bg-[#F3F4F6] border border-[#E6E8EC] text-[11px] text-[#374151] cursor-pointer"
              >
                {q.query}
              </button>
            ))}
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 px-3.5 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div className="mt-3 px-3.5 py-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
            {statusMsg}
          </div>
        )}

        {/* Discovered Results Table */}
        {ideas.length > 0 && (
          <div className="mt-4 pt-4 border-t border-[#E6E8EC]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['all', 'question', 'commercial', 'comparison', 'local', 'alpha', 'base'] as const).map(
                  (mod) => {
                    const count = modifierCounts[mod] ?? 0;
                    if (mod !== 'all' && count === 0) return null;
                    return (
                      <button
                        key={mod}
                        type="button"
                        onClick={() => setModifierFilter(mod)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize cursor-pointer ${
                          modifierFilter === mod
                            ? 'bg-[#111827] text-white'
                            : 'bg-[#F3F4F6] text-[#4B5563] hover:text-[#111827]'
                        }`}
                      >
                        {mod === 'all' ? 'All' : mod} ({count})
                      </button>
                    );
                  }
                )}
              </div>

              {meta && (
                <span className="text-[11px] text-[#6B7280] tabular-nums">
                  {meta.cacheHit ? 'Cache Hit ($0)' : `Source: ${meta.provider}`} · Cost: $
                  {meta.costUsd.toFixed(2)}
                </span>
              )}
            </div>

            <div className="overflow-x-auto max-h-[380px]">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
                    <th className="py-2 font-medium">Keyword Idea</th>
                    <th className="py-2 font-medium">Type</th>
                    <th className="py-2 font-medium">Intent</th>
                    <th className="py-2 font-medium">GSC (30d)</th>
                    <th className="py-2 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6]">
                  {filteredIdeas.map((idea) => {
                    const isTracked =
                      idea.isTracked || trackedSet.has(idea.normalizedKeyword) || trackedSet.has(idea.keyword);
                    return (
                      <tr key={idea.normalizedKeyword}>
                        <td className="py-2 font-medium text-[#111827]">
                          {idea.keyword}
                        </td>
                        <td className="py-2">
                          <span className="px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#4B5563] text-[10px] capitalize">
                            {idea.modifierType.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                              INTENT_COLORS[idea.intent] ?? 'bg-[#F3F4F6] text-[#374151]'
                            }`}
                          >
                            {idea.intent.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-2 text-[11px] text-[#6B7280] tabular-nums">
                          {idea.gscStats
                            ? `${idea.gscStats.impressions} impr · #${idea.gscStats.avgPosition}`
                            : 'New Opportunity'}
                        </td>
                        <td className="py-2 text-right whitespace-nowrap space-x-1.5">
                          <Link
                            href={`/agency/projects/${projectId}/briefs?keyword=${encodeURIComponent(
                              idea.keyword
                            )}`}
                            className="inline-flex items-center px-2 py-1 rounded-lg border border-[#E6E8EC] text-[11px] text-[#374151] hover:bg-[#F9FAFB]"
                          >
                            Brief
                          </Link>
                          <button
                            type="button"
                            disabled={isTracked}
                            onClick={() => void onTrackKeyword(idea.keyword)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E6E8EC] text-[11px] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer"
                          >
                            {isTracked ? (
                              <>
                                <CheckCircle2 className="w-3 h-3 text-[#059669]" />
                                <span>Tracked</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3 h-3" />
                                <span>Track</span>
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Saved AI Topic Clusters */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E6E8EC]">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-4 h-4 text-[#4F7CAC]" />
            <h2 className="text-sm font-semibold text-[#111827]">
              AI Topic Clusters & Pillar Architecture
            </h2>
          </div>
          <span className="text-[11px] text-[#6B7280] tabular-nums">
            {clusters.length} saved cluster{clusters.length === 1 ? '' : 's'}
          </span>
        </div>

        {clusters.length === 0 ? (
          <div className="py-6 text-center text-xs text-[#6B7280]">
            Run <strong>Discover Free Keywords</strong> above and click{' '}
            <strong>Cluster with AI</strong> to organize non-cannibalizing pillar pages.
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {clusters.map((c) => (
              <div
                key={c.id}
                className="rounded-xl border border-[#E6E8EC] bg-[#F9FAFB] p-4 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-[#111827]">
                        {c.clusterName}
                      </h3>
                      <div className="text-[11px] text-[#6B7280] mt-0.5">
                        Pillar: <code className="text-[#111827]">{c.pillarPageRecommendation}</code>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${
                        INTENT_COLORS[c.primaryIntent] ?? 'bg-white text-[#374151]'
                      }`}
                    >
                      {c.primaryIntent.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {(c.keywordsJson ?? []).slice(0, 8).map((kw) => (
                      <span
                        key={kw.keyword}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#E6E8EC] text-[11px] text-[#374151]"
                      >
                        <span>{kw.keyword}</span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[#E6E8EC] text-[11px] text-[#6B7280]">
                  <span>Seed: {c.seedKeyword}</span>
                  <Link
                    href={`/agency/projects/${projectId}/briefs?keyword=${encodeURIComponent(
                      c.keywordsJson?.[0]?.keyword ?? c.seedKeyword
                    )}`}
                    className="text-[#E85D3F] font-medium hover:underline"
                  >
                    Draft Pillar Brief →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
