'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Link2,
  RefreshCw,
  TrendingDown,
} from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { WeeklyRoadmapPanel } from '@/components/portal/WeeklyRoadmapPanel';
import { ChartAnnotationsPanel } from '@/components/projects/ChartAnnotationsPanel';
import { ProjectAnalyticsCharts } from '@/components/analytics/ProjectAnalyticsCharts';
import { ProAnalyticsPanel } from '@/components/analytics/ProAnalyticsPanel';
import { CtrOptimizerModal } from '@/components/projects/CtrOptimizerModal';
import type { ProjectOverviewData } from '@/lib/project-overview';
import type { AppRole } from '@seo/db/schema';

interface ProjectOverviewClientProps {
  mode: 'agency' | 'portal';
  user: { name: string; email: string; role: AppRole };
  organization: {
    id: string;
    name: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  data: ProjectOverviewData;
}

function DeltaBadge({
  value,
  invert = false,
}: {
  value: number | null;
  invert?: boolean;
}) {
  if (value === null) {
    return (
      <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-[#F3F4F6] text-[#6B7280]">
        —
      </span>
    );
  }
  const good = invert ? value <= 0 : value >= 0;
  return (
    <span
      className={`text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${
        good
          ? 'bg-[#ECFDF5] text-[#059669]'
          : 'bg-[#FFF4ED] text-[#C2410C]'
      }`}
    >
      {value > 0 ? `+${value}%` : `${value}%`}
    </span>
  );
}

export function ProjectOverviewClient({
  mode,
  user,
  organization,
  data,
}: ProjectOverviewClientProps) {
  const router = useRouter();
  const rawOrgColor = organization.primaryColor?.trim().toLowerCase() ?? '';
  const isVeryDarkBrand = (() => {
    const m = /^#?([0-9a-f]{6})$/.exec(rawOrgColor);
    if (!m) return false;
    const hex = m[1]!;
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luminance < 0.2;
  })();
  const accent =
    mode === 'portal' && organization.primaryColor && !isVeryDarkBrand
      ? organization.primaryColor
      : '#E85D3F';

  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'cannibalization' | 'decay' | 'integrations'>(
    'cannibalization'
  );
  const [expandedQuery, setExpandedQuery] = useState<string | null>(
    data.cannibalization[0]?.query ?? null
  );
  const [expandedPage, setExpandedPage] = useState<string | null>(
    data.decliningPages[0]?.page ?? null
  );
  const [hoverIdx, setHoverIdx] = useState<number | null>(
    data.dailyTrend.length > 0 ? data.dailyTrend.length - 1 : null
  );
  const [showClicks, setShowClicks] = useState(true);
  const [showImpressions, setShowImpressions] = useState(true);

  // Agency integration & sync state
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [refreshingDecayPage, setRefreshingDecayPage] = useState<string | null>(null);
  const [showCtrModal, setShowCtrModal] = useState(false);
  const [providerInput, setProviderInput] = useState<'google_gsc' | 'google_ga4' | 'bing_webmaster'>('google_gsc');
  const [propertyInput, setPropertyInput] = useState(data.project.gscPropertyUri ?? '');
  const [tokenInput, setTokenInput] = useState('');
  const [savingInt, setSavingInt] = useState(false);

  // Shared agency integration binding state
  const [googleSharedId, setGoogleSharedId] = useState<string>(
    data.project.googleAgencyIntegrationId ?? ''
  );
  const [bingSharedId, setBingSharedId] = useState<string>(
    data.project.bingAgencyIntegrationId ?? ''
  );
  const [gscUriInput, setGscUriInput] = useState<string>(
    data.project.gscPropertyUri ?? ''
  );
  const [ga4PropInput, setGa4PropInput] = useState<string>(
    data.project.ga4PropertyId ?? ''
  );
  const [bingSiteInput, setBingSiteInput] = useState<string>(
    data.project.bingSiteUrl ?? ''
  );
  const [gscSitesList, setGscSitesList] = useState<
    Array<{ siteUrl: string; permissionLevel: string }>
  >([]);
  const [ga4PropsList, setGa4PropsList] = useState<
    Array<{ propertyId: string; displayName: string; accountName: string }>
  >([]);
  const [ga4Notice, setGa4Notice] = useState<string | null>(null);
  const [bingSitesList, setBingSitesList] = useState<
    Array<{ url: string; isVerified: boolean }>
  >([]);
  const [loadingProps, setLoadingProps] = useState(false);
  const [savingBinding, setSavingBinding] = useState(false);
  const [showPerProjectOverride, setShowPerProjectOverride] = useState(false);

  useEffect(() => {
    if (activeTab !== 'integrations' || mode !== 'agency' || !googleSharedId) {
      return;
    }
    let cancelled = false;
    setLoadingProps(true);
    setGa4Notice(null);
    fetch(`/api/agency/integrations/${googleSharedId}/properties`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.error) {
          setGa4Notice(json.error);
          return;
        }
        setGscSitesList(Array.isArray(json.gscSites) ? json.gscSites : []);
        setGa4PropsList(Array.isArray(json.ga4Properties) ? json.ga4Properties : []);
        if (json.ga4Available === false && json.ga4Error) {
          setGa4Notice(json.ga4Error);
        }
      })
      .catch(() => {
        if (!cancelled) setGa4Notice('Unable to load Google properties.');
      })
      .finally(() => {
        if (!cancelled) setLoadingProps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, mode, googleSharedId]);

  useEffect(() => {
    if (activeTab !== 'integrations' || mode !== 'agency' || !bingSharedId) {
      return;
    }
    let cancelled = false;
    fetch(`/api/agency/integrations/${bingSharedId}/properties`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        setBingSitesList(Array.isArray(json.sites) ? json.sites : []);
      })
      .catch(() => {
        // fallback to manual input
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, mode, bingSharedId]);

  async function handleSaveBinding(e: React.FormEvent) {
    e.preventDefault();
    setSavingBinding(true);
    setSyncStatus(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${data.project.id}/integrations-binding`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            googleAgencyIntegrationId: googleSharedId || null,
            bingAgencyIntegrationId: bingSharedId || null,
            gscPropertyUri: gscUriInput.trim() || null,
            ga4PropertyId: ga4PropInput.trim() || null,
            bingSiteUrl: bingSiteInput.trim() || null,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setSyncStatus(json.error ?? 'Failed to save shared integration binding');
      } else {
        setSyncStatus('Saved shared integration binding and property IDs.');
        router.refresh();
      }
    } finally {
      setSavingBinding(false);
    }
  }

  const filteredCannib = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.cannibalization;
    return data.cannibalization.filter(
      (c) =>
        c.query.toLowerCase().includes(q) ||
        c.competingPages.some((p) => p.page.toLowerCase().includes(q))
    );
  }, [data.cannibalization, search]);

  const filteredDecay = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data.decliningPages;
    return data.decliningPages.filter((d) => d.page.toLowerCase().includes(q));
  }, [data.decliningPages, search]);

  // SVG chart coordinates (viewBox 640 x 190)
  const chartGeom = useMemo(() => {
    const pts = data.dailyTrend;
    if (pts.length === 0) return null;
    const width = 640;
    const height = 180;
    const padX = 16;
    const padY = 18;
    const maxClicks = Math.max(1, ...pts.map((p) => p.clicks));
    const maxImpr = Math.max(1, ...pts.map((p) => p.impressions));

    const coords = pts.map((p, idx) => {
      const x =
        pts.length === 1
          ? width / 2
          : padX + (idx / (pts.length - 1)) * (width - padX * 2);
      const yClicks =
        height - padY - (p.clicks / maxClicks) * (height - padY * 2);
      const yImpr =
        height - padY - (p.impressions / maxImpr) * (height - padY * 2);
      return { ...p, x, yClicks, yImpr };
    });

    const clicksPath = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.yClicks.toFixed(1)}`)
      .join(' ');
    const imprPath = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.yImpr.toFixed(1)}`)
      .join(' ');

    return { width, height, coords, clicksPath, imprPath };
  }, [data.dailyTrend]);

  async function handleTriggerSync(backfillDays = 4) {
    setSyncing(true);
    setSyncStatus(null);
    try {
      const res = await fetch(`/api/agency/projects/${data.project.id}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backfillDays }),
      });
      const json = await res.json();
      if (!res.ok) {
        setSyncStatus(json.error ?? 'Failed to queue sync');
      } else {
        setSyncStatus(`Sync queued (Job #${json.jobId}).`);
        router.refresh();
      }
    } catch {
      setSyncStatus('Redis/worker queue unavailable — check Redis connection.');
    } finally {
      setSyncing(false);
    }
  }

  async function handleSaveIntegration(e: React.FormEvent) {
    e.preventDefault();
    setSavingInt(true);
    setSyncStatus(null);
    try {
      const res = await fetch(
        `/api/agency/projects/${data.project.id}/integrations`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: providerInput,
            propertyIdentifier: propertyInput,
            refreshTokenOrKey: tokenInput,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setSyncStatus(json.error ?? 'Failed to save integration');
      } else {
        setTokenInput('');
        setSyncStatus(`Encrypted and saved ${providerInput} credentials.`);
        router.refresh();
      }
    } finally {
      setSavingInt(false);
    }
  }

  const clientOpr = data.kpis.clientOpenPageRank;
  const ringOffset =
    clientOpr !== null
      ? Math.max(0, 188.5 - (188.5 * Math.min(clientOpr, 10)) / 10)
      : 188.5;

  const activePoint =
    chartGeom && hoverIdx !== null ? chartGeom.coords[hoverIdx] ?? null : null;

  return (
    <AppShell
      mode={mode}
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor={accent}
      user={user}
      activeOrgId={organization.id}
      searchQuery={search}
      onSearchChange={setSearch}
    >
      {/* Breadcrumb & Quick Sync Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <Link
            href={mode === 'agency' ? '/agency' : '/portal'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </Link>
          <div>
            <h1 className="text-base font-semibold text-[#111827]">
              {data.project.name}
            </h1>
            <p className="text-xs text-[#6B7280]">{data.project.domain}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex max-w-full overflow-x-auto flex-nowrap rounded-xl bg-white border border-[#E6E8EC] p-0.5 text-xs">
            <Link
              href={
                mode === 'agency'
                  ? `/agency/projects/${data.project.id}`
                  : `/portal/projects/${data.project.id}`
              }
              className="px-3 py-1 rounded-lg bg-[#F3F4F6] text-[#111827] font-medium whitespace-nowrap"
            >
              Overview
            </Link>
            <Link
              href={
                mode === 'agency'
                  ? `/agency/projects/${data.project.id}/health`
                  : `/portal/projects/${data.project.id}/health`
              }
              className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
            >
              Site Health
            </Link>
            {mode === 'agency' ? (
              <>
                <Link
                  href={`/agency/projects/${data.project.id}/competitors`}
                  className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
                >
                  Competitors & Gap
                </Link>
                <Link
                  href={`/agency/projects/${data.project.id}/action-plan`}
                  className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
                >
                  Action Plan
                </Link>
                <Link
                  href={`/agency/projects/${data.project.id}/backlinks`}
                  className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
                >
                  Backlinks
                </Link>
                <Link
                  href={`/agency/projects/${data.project.id}/geo`}
                  className="px-2.5 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
                >
                  AI Visibility
                </Link>
                <Link
                  href={`/agency/projects/${data.project.id}/briefs`}
                  className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
                >
                  Content Briefs
                </Link>
                <Link
                  href={`/agency/projects/${data.project.id}/reports`}
                  className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
                >
                  Reports
                </Link>
              </>
            ) : (
              <Link
                href={`/portal/projects/${data.project.id}/reports`}
                className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
              >
                Reports
              </Link>
            )}
          </div>

          {mode === 'agency' && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => handleTriggerSync(4)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium text-white cursor-pointer disabled:opacity-60 whitespace-nowrap"
              style={{ backgroundColor: accent }}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Queueing...' : 'Sync Data'}</span>
            </button>
          )}
        </div>
      </div>

      {syncStatus && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-white border border-[#E6E8EC] text-xs text-[#374151]">
          {syncStatus}
        </div>
      )}

      <WeeklyRoadmapPanel projectId={data.project.id} mode={mode} />

      {/* 6-Metric Top KPI Strip */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl px-5 py-4 mb-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            GSC Clicks (28d)
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">
              {data.kpis.clicks28d.toLocaleString()}
            </span>
            <DeltaBadge value={data.kpis.clicksPctChange} />
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Impressions (28d)
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">
              {data.kpis.impressions28d.toLocaleString()}
            </span>
            <DeltaBadge value={data.kpis.impressionsPctChange} />
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">Avg CTR</div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">{data.kpis.avgCtr28d}%</span>
            <span className="text-[11px] text-[#6B7280]">28d</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Avg Position
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">
              {data.kpis.avgPosition28d || '—'}
            </span>
            <span className="text-[11px] text-[#6B7280]">
              prev {data.kpis.prevAvgPosition28d || '—'}
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            GA4 Organic
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">
              {data.kpis.ga4Sessions28d.toLocaleString()}
            </span>
            <span className="text-[11px] text-[#6B7280]">
              {data.kpis.ga4Conversions28d} conv
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            OpenPageRank
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">
              {clientOpr !== null ? clientOpr.toFixed(2) : '—'}
            </span>
            <span className="text-[11px] text-[#6B7280]">/ 10</span>
          </div>
        </div>
      </div>

      {/* Interactive Visual Analytics Suite: Composed Chart, World Traffic Map, Channel/Device Donuts & Bar Charts */}
      <div className="mb-5 space-y-4">
        <ProjectAnalyticsCharts
          projectId={data.project.id}
          mode={mode}
          accent={accent}
          targetCountry={data.project.targetCountry}
          dailyTrend={data.dailyTrend}
          annotations={data.annotations}
          authorityComparison={data.authorityComparison}
        />
        <div className="bg-white border border-[#E6E8EC] rounded-2xl px-5 pb-4 pt-1">
          <ChartAnnotationsPanel
            projectId={data.project.id}
            mode={mode}
            initialAnnotations={data.annotations}
            onChanged={() => router.refresh()}
          />
        </div>
      </div>

      <ProAnalyticsPanel projectId={data.project.id} mode={mode} />

      {/* Main 2-Column Bento Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left/Center (~70%) */}
        <div className="xl:col-span-8 space-y-5">
          {/* Tabbed Intelligence Table with Inline Row Expansion */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6E8EC]">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('cannibalization')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    activeTab === 'cannibalization'
                      ? 'bg-[#F3F4F6] text-[#111827]'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  Keyword Cannibalization ({data.cannibalization.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('decay')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                    activeTab === 'decay'
                      ? 'bg-[#F3F4F6] text-[#111827]'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  Declining Pages ({data.decliningPages.length})
                </button>
                {mode === 'agency' && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('integrations')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      activeTab === 'integrations'
                        ? 'bg-[#F3F4F6] text-[#111827]'
                        : 'text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    Data Sources & OAuth
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {mode === 'agency' && (
                  <button
                    type="button"
                    onClick={() => setShowCtrModal(true)}
                    className="px-2.5 py-1 rounded-lg bg-[#E85D3F] text-white text-[11px] font-medium cursor-pointer"
                  >
                    CTR Optimizer
                  </button>
                )}
                {activeTab !== 'integrations' && (
                  <a
                    href={
                      mode === 'agency'
                        ? `/api/agency/projects/${data.project.id}/export?type=${
                            activeTab === 'decay' ? 'declining' : 'cannibalization'
                          }`
                        : `/api/portal/projects/${data.project.id}/export?type=${
                            activeTab === 'decay' ? 'declining' : 'cannibalization'
                          }`
                    }
                    className="px-2.5 py-1 rounded-lg border border-[#E6E8EC] bg-white hover:bg-[#F9FAFB] text-[11px] font-medium text-[#374151]"
                  >
                    Export CSV
                  </a>
                )}
                <span className="text-[11px] text-[#6B7280]">
                  {mode === 'agency'
                    ? 'Automated Search Insights'
                    : 'Search Performance Signals'}
                </span>
              </div>
            </div>

            {/* Tab 1: Keyword Cannibalization */}
            {activeTab === 'cannibalization' && (
              <div className="mt-4 space-y-2.5">
                {filteredCannib.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#6B7280]">
                    No cannibalized queries detected in the trailing 30 days.
                  </div>
                ) : (
                  filteredCannib.map((item) => {
                    const isOpen = expandedQuery === item.query;
                    return (
                      <div
                        key={item.query}
                        className={`rounded-xl border transition-colors ${
                          isOpen
                            ? 'border-[#E85D3F]/50 bg-[#FFFDFC]'
                            : 'border-[#E6E8EC] bg-white'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedQuery(isOpen ? null : item.query)
                          }
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {isOpen ? (
                              <ChevronDown
                                className="w-4 h-4 shrink-0"
                                style={{ color: accent }}
                              />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                            )}
                            <span className="text-xs font-semibold text-[#111827] truncate">
                              {item.query}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 tabular-nums text-[11px]">
                            <span className="px-2 py-0.5 rounded-full bg-[#FFF4ED] text-[#C2410C]">
                              {item.competingUrlCount} competing URLs
                            </span>
                            <span className="text-[#6B7280]">
                              {item.totalImpressions.toLocaleString()} impr
                            </span>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="px-4 pb-3 pt-2 border-t border-[#F3F4F6] space-y-1.5">
                            {item.competingPages.map((pg) => (
                              <div
                                key={pg.page}
                                className="flex flex-wrap items-center justify-between gap-2 text-xs py-1 px-2 rounded-lg bg-[#F9FAFB] tabular-nums"
                              >
                                <span className="text-[#374151] truncate max-w-md">
                                  {pg.page}
                                </span>
                                <div className="flex items-center gap-3 text-[#6B7280]">
                                  <span>{pg.impression_share_pct}% share</span>
                                  <span>{pg.clicks} clicks</span>
                                  <span>pos {pg.avg_position}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Tab 2: Declining Pages */}
            {activeTab === 'decay' && (
              <div className="mt-4 space-y-2.5">
                {filteredDecay.length === 0 ? (
                  <div className="py-8 text-center text-xs text-[#6B7280]">
                    No declining pages detected (28d vs prior 28d).
                  </div>
                ) : (
                  filteredDecay.map((item) => {
                    const isOpen = expandedPage === item.page;
                    return (
                      <div
                        key={item.page}
                        className={`rounded-xl border transition-colors ${
                          isOpen
                            ? 'border-[#E85D3F]/50 bg-[#FFFDFC]'
                            : 'border-[#E6E8EC] bg-white'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPage(isOpen ? null : item.page)
                          }
                          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <TrendingDown
                              className="w-4 h-4 shrink-0"
                              style={{ color: accent }}
                            />
                            <span className="text-xs font-medium text-[#111827] truncate">
                              {item.page}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 tabular-nums text-[11px]">
                            <span className="px-2 py-0.5 rounded-full bg-[#FFF4ED] text-[#C2410C]">
                              {item.clickDelta} clicks (
                              {item.clickChangePct ?? 0}%)
                            </span>
                          </div>
                        </button>

                        {isOpen && (
                          <div className="px-4 pb-3 pt-2 border-t border-[#F3F4F6] space-y-3 text-xs tabular-nums">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                              <div>
                                <div className="text-[#6B7280]">Recent 28d</div>
                                <div className="font-medium">
                                  {item.recentClicks} clicks
                                </div>
                              </div>
                              <div>
                                <div className="text-[#6B7280]">Prior 28d</div>
                                <div className="font-medium">
                                  {item.prevClicks} clicks
                                </div>
                              </div>
                              <div>
                                <div className="text-[#6B7280]">Recent Pos</div>
                                <div className="font-medium">
                                  {item.recentAvgPosition ?? '—'}
                                </div>
                              </div>
                              <div>
                                <div className="text-[#6B7280]">Pos Shift</div>
                                <div className="font-medium text-[#C2410C]">
                                  {item.positionDelta !== null
                                    ? `+${item.positionDelta}`
                                    : '—'}
                                </div>
                              </div>
                            </div>
                            {mode === 'agency' && (
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  disabled={refreshingDecayPage === item.page}
                                  onClick={async () => {
                                    setRefreshingDecayPage(item.page);
                                    setSyncStatus(null);
                                    try {
                                      const res = await fetch(
                                        `/api/agency/projects/${data.project.id}/decay-refresh`,
                                        {
                                          method: 'POST',
                                          headers: { 'Content-Type': 'application/json' },
                                          body: JSON.stringify({
                                            pageUrl: item.page,
                                            clickDelta: item.clickDelta,
                                          }),
                                        }
                                      );
                                      if (res.ok) {
                                        setSyncStatus(
                                          `Created Next Week refresh task for ${item.page}.`
                                        );
                                      } else {
                                        const j = (await res.json()) as { error?: string };
                                        setSyncStatus(j.error ?? 'Failed to create refresh task.');
                                      }
                                    } finally {
                                      setRefreshingDecayPage(null);
                                    }
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-[#E85D3F] text-white text-[11px] font-medium cursor-pointer disabled:opacity-60"
                                >
                                  {refreshingDecayPage === item.page
                                    ? 'Analyzing...'
                                    : 'Refresh & Create Task'}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Tab 3 (Agency Only): Shared Agency Bindings & Optional Per-Project Overrides */}
            {activeTab === 'integrations' && mode === 'agency' && (
              <div className="mt-4 space-y-5">
                <form
                  onSubmit={handleSaveBinding}
                  className="p-4 rounded-xl bg-white border border-[#E6E8EC] space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#111827]">
                        Shared Agency Connections
                      </div>
                      <p className="text-[11px] text-[#6B7280]">
                        Select an agency-wide Google or Bing connection managed in{' '}
                        <Link
                          href="/agency/settings/integrations"
                          className="text-[#E85D3F] underline"
                        >
                          Shared Integrations
                        </Link>
                        .
                      </p>
                    </div>
                    {loadingProps && (
                      <span className="text-[11px] text-[#6B7280]">
                        Loading properties...
                      </span>
                    )}
                  </div>

                  {/* Shared Google Binding */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                        Google Connection
                      </label>
                      <select
                        value={googleSharedId}
                        onChange={(e) => setGoogleSharedId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
                      >
                        <option value="">None / Use per-project override</option>
                        {(data.sharedAgencyIntegrations ?? [])
                          .filter((i) => i.provider === 'google')
                          .map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.accountLabel}
                              {i.accountEmail ? ` (${i.accountEmail})` : ''} [{i.status}]
                            </option>
                          ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                        GSC Property URI
                      </label>
                      {gscSitesList.length > 0 && (
                        <select
                          value={gscUriInput}
                          onChange={(e) => setGscUriInput(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl mb-1.5"
                        >
                          <option value="">Select GSC property...</option>
                          {gscSitesList.map((s) => (
                            <option key={s.siteUrl} value={s.siteUrl}>
                              {s.siteUrl}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={gscUriInput}
                        onChange={(e) => setGscUriInput(e.target.value)}
                        placeholder="sc-domain:example.com"
                        className="w-full px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                        GA4 Property ID
                      </label>
                      {ga4PropsList.length > 0 && (
                        <select
                          value={ga4PropInput}
                          onChange={(e) => setGa4PropInput(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl mb-1.5"
                        >
                          <option value="">Select GA4 property...</option>
                          {ga4PropsList.map((p) => (
                            <option key={p.propertyId} value={p.propertyId}>
                              {p.displayName} ({p.propertyId})
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={ga4PropInput}
                        onChange={(e) => setGa4PropInput(e.target.value)}
                        placeholder="properties/123456789"
                        className="w-full px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl"
                      />
                    </div>
                  </div>

                  {ga4Notice && (
                    <div className="px-3 py-2 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E]">
                      {ga4Notice}
                    </div>
                  )}

                  {/* Shared Bing Binding */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-[#F3F4F6]">
                    <div>
                      <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                        Bing Connection
                      </label>
                      <select
                        value={bingSharedId}
                        onChange={(e) => setBingSharedId(e.target.value)}
                        className="w-full px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
                      >
                        <option value="">None / Use per-project override</option>
                        {(data.sharedAgencyIntegrations ?? [])
                          .filter((i) => i.provider === 'bing')
                          .map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.accountLabel} [{i.status}]
                            </option>
                          ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[#6B7280] mb-1">
                        Bing Verified Site URL
                      </label>
                      {bingSitesList.length > 0 && (
                        <select
                          value={bingSiteInput}
                          onChange={(e) => setBingSiteInput(e.target.value)}
                          className="w-full px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl mb-1.5"
                        >
                          <option value="">Select Bing site...</option>
                          {bingSitesList.map((s) => (
                            <option key={s.url} value={s.url}>
                              {s.url}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={bingSiteInput}
                        onChange={(e) => setBingSiteInput(e.target.value)}
                        placeholder="https://example.com/"
                        className="w-full px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={savingBinding}
                    className="px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer disabled:opacity-60"
                    style={{ backgroundColor: accent }}
                  >
                    {savingBinding ? 'Saving Binding...' : 'Save Shared Integration Binding'}
                  </button>
                </form>

                {/* Expandable Per-Project Dedicated Login Override */}
                <div className="border border-[#E6E8EC] rounded-xl bg-[#F9FAFB]">
                  <button
                    type="button"
                    onClick={() => setShowPerProjectOverride((v) => !v)}
                    className="w-full px-4 py-3 flex items-center justify-between text-xs font-medium text-[#374151] cursor-pointer"
                  >
                    <span>Use dedicated per-project login (optional override)</span>
                    {showPerProjectOverride ? (
                      <ChevronDown className="w-4 h-4" />
                    ) : (
                      <ChevronRight className="w-4 h-4" />
                    )}
                  </button>

                  {showPerProjectOverride && (
                    <div className="px-4 pb-4 space-y-4 border-t border-[#E6E8EC] pt-3">
                      <div className="flex flex-wrap gap-2">
                        <a
                          href={`/api/agency/projects/${data.project.id}/oauth/google?provider=google_gsc`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white border border-[#E6E8EC] hover:bg-[#F9FAFB]"
                        >
                          Connect Dedicated GSC OAuth
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        <a
                          href={`/api/agency/projects/${data.project.id}/oauth/google?provider=google_ga4`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white border border-[#E6E8EC] hover:bg-[#F9FAFB]"
                        >
                          Connect Dedicated GA4 OAuth
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>

                      <form
                        onSubmit={handleSaveIntegration}
                        className="p-4 rounded-xl bg-white border border-[#E6E8EC] space-y-3"
                      >
                        <div className="text-xs font-semibold text-[#111827]">
                          Save Dedicated Encrypted Credential (AES-256-GCM)
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <select
                            value={providerInput}
                            onChange={(e) =>
                              setProviderInput(
                                e.target.value as
                                  | 'google_gsc'
                                  | 'google_ga4'
                                  | 'bing_webmaster'
                              )
                            }
                            className="px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl"
                          >
                            <option value="google_gsc">Google Search Console</option>
                            <option value="google_ga4">Google Analytics 4</option>
                            <option value="bing_webmaster">Bing Webmaster</option>
                          </select>
                          <input
                            required
                            value={propertyInput}
                            onChange={(e) => setPropertyInput(e.target.value)}
                            placeholder="sc-domain:example.com or properties/123"
                            className="px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl"
                          />
                          <input
                            required
                            type="password"
                            value={tokenInput}
                            onChange={(e) => setTokenInput(e.target.value)}
                            placeholder="OAuth refresh token or Bing API key"
                            className="px-3 py-2 text-xs bg-white border border-[#E6E8EC] rounded-xl"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={savingInt}
                          className="px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
                          style={{ backgroundColor: accent }}
                        >
                          {savingInt ? 'Encrypting...' : 'Save Encrypted Credential'}
                        </button>
                      </form>
                    </div>
                  )}
                </div>

                {data.integrations && data.integrations.length > 0 && (
                  <div className="space-y-1.5 text-xs">
                    {data.integrations.map((i) => (
                      <div
                        key={i.provider}
                        className="flex items-center justify-between px-3 py-2 rounded-xl border border-[#E6E8EC]"
                      >
                        <span className="font-medium">{i.provider}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669] text-[11px]">
                          {i.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Rail Bento Cards (~30%) */}
        <div className="xl:col-span-4 space-y-5">
          {/* OpenPageRank Authority Card */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-[#111827]">
                Domain Authority (OpenPageRank)
              </h2>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
                {mode === 'agency' ? '$0 Bulk API' : 'Authority Benchmark'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <div className="text-2xl font-semibold tabular-nums">
                  {clientOpr !== null ? clientOpr.toFixed(2) : '—'}
                </div>
                <div className="text-xs text-[#6B7280]">
                  Client OPR (0–10 scale)
                </div>
              </div>
              <div className="relative w-[72px] h-[72px] shrink-0 flex items-center justify-center">
                <svg className="w-[72px] h-[72px] -rotate-90" viewBox="0 0 72 72">
                  <circle
                    cx="36"
                    cy="36"
                    r="30"
                    fill="none"
                    stroke="#F3F4F6"
                    strokeWidth="6"
                  />
                  <circle
                    cx="36"
                    cy="36"
                    r="30"
                    fill="none"
                    stroke={accent}
                    strokeWidth="6"
                    strokeDasharray="188.5"
                    strokeDashoffset={ringOffset}
                    strokeLinecap="round"
                  />
                </svg>
                <span className="absolute text-xs font-semibold tabular-nums">
                  {clientOpr !== null ? clientOpr.toFixed(1) : '—'}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-[#F3F4F6]">
              {data.authorityComparison.map((item) => (
                <div key={item.domain} className="space-y-1">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span
                      className={`truncate max-w-[190px] ${
                        item.isClient ? 'font-semibold text-[#111827]' : 'text-[#6B7280]'
                      }`}
                    >
                      {item.domain}
                    </span>
                    <span className="font-medium">
                      {item.openPageRank !== null
                        ? item.openPageRank.toFixed(2)
                        : 'Pending'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#F3F4F6] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, ((item.openPageRank ?? 0) / 10) * 100)}%`,
                        backgroundColor: item.isClient ? accent : '#4F7CAC',
                      }}
                    />
                  </div>
                </div>
              ))}
                <div className="pt-2.5 border-t border-[#F3F4F6] flex items-center justify-between text-xs tabular-nums">
                  <span className="truncate max-w-[190px] text-[#6B7280]">
                    AI Search Visibility (GEO)
                  </span>
                  <span className="font-semibold text-[#111827]">
                    {data.geoVisibility.totalChecks > 0
                      ? `${data.geoVisibility.shareOfVoicePct}% SoV (${data.geoVisibility.totalChecks} checks)`
                      : 'Pending Setup'}
                  </span>
                </div>
            </div>
          </div>

          {/* Bing Backlinks Card */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-[#4F7CAC]" />
                <h2 className="text-sm font-semibold text-[#111827]">
                  Bing Backlink Snapshot
                </h2>
              </div>
              <span className="text-[11px] text-[#6B7280] tabular-nums">
                {data.bingBacklinks.snapshotDate ?? 'Not synced'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 mb-3 tabular-nums">
              <div className="p-3 rounded-xl bg-[#F9FAFB]">
                <div className="text-[11px] text-[#6B7280]">Referring Domains</div>
                <div className="text-lg font-semibold mt-0.5">
                  {data.bingBacklinks.referringDomainsCount}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#F9FAFB]">
                <div className="text-[11px] text-[#6B7280]">Total Links</div>
                <div className="text-lg font-semibold mt-0.5">
                  {data.bingBacklinks.totalLinksCount}
                </div>
              </div>
            </div>

            {data.bingBacklinks.topReferrers.length > 0 ? (
              <ul className="space-y-1.5 text-xs tabular-nums">
                {data.bingBacklinks.topReferrers.slice(0, 5).map((ref) => (
                  <li
                    key={ref.url}
                    className="flex items-center justify-between text-[#4B5563]"
                  >
                    <span className="truncate max-w-[180px]">{ref.url}</span>
                    <span className="font-medium text-[#111827]">{ref.count}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex items-center gap-2 text-xs text-[#6B7280]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {mode === 'agency'
                    ? 'Connect Bing Webmaster to view top referring domains.'
                    : 'Referring domain summary will appear after the next sync.'}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {mode === 'agency' && showCtrModal && (
        <CtrOptimizerModal
          projectId={data.project.id}
          defaultUrl={data.project.domain}
          onClose={() => setShowCtrModal(false)}
        />
      )}
    </AppShell>
  );
}
