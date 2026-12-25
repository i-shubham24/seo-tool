'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Globe,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AutoOnboardModal } from '@/components/agency/AutoOnboardModal';
import { InsightsFeed } from '@/components/insights/InsightsFeed';
import { AppShell } from '@/components/shell/AppShell';
import { Select } from '@/components/ui/Select';
import { CountryCombobox } from '@/components/ui/CountryCombobox';
import type { AppRole } from '@seo/db/schema';

export interface ProjectRow {
  id: string;
  organizationId: string;
  name: string;
  domain: string;
  normalizedDomain: string;
  targetCountry: string;
  targetLanguage: string;
  isActive: boolean;
}

export interface CompetitorRow {
  id: string;
  projectId: string;
  competitorDomain: string;
  normalizedDomain: string;
}

export interface KeywordRow {
  id: string;
  projectId: string;
  keyword: string;
  country: string;
  device: string;
  trackFrequency: string;
  maxDepth: number;
  isPriority: boolean;
}

export interface BudgetSummary {
  organizationId: string;
  organizationName: string;
  budgetMicroUsd: number;
  spentMicroUsd: number;
  remainingMicroUsd: number;
  cacheHitsCount: number;
  paidCallsCount: number;
  budgetUtilizationPct: string | null;
}

const NEW_CLIENT = '__new__';

interface AgencyDashboardClientProps {
  user: { name: string; email: string; role: AppRole };
  activeOrg: {
    id: string;
    name: string;
    primaryColor: string;
    whiteLabelLogoUrl: string | null;
    monthlyApiBudgetCents: number;
  };
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    monthlyApiBudgetCents: number;
    primaryColor: string;
  }>;
  projects: ProjectRow[];
  competitors: CompetitorRow[];
  keywords: KeywordRow[];
  budget: BudgetSummary;
  initialTab?: 'projects' | 'research' | 'orgs';
}

export function AgencyDashboardClient({
  user,
  activeOrg,
  organizations,
  projects,
  competitors,
  keywords,
  budget,
  initialTab = 'projects',
}: AgencyDashboardClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'projects' | 'research' | 'orgs'>(
    initialTab
  );

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'research' || tabParam === 'orgs' || tabParam === 'projects') {
      setActiveTab(tabParam);
    }
  }, [searchParams]);
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(
    projects[0]?.id ?? null
  );

  // Modals (Super Admin only)
  const [showOrgModal, setShowOrgModal] = useState(false);
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [showOnboardModal, setShowOnboardModal] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string } | null>(null);
  const [removeConfirm, setRemoveConfirm] = useState('');
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Form States
  const [orgName, setOrgName] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [orgBudgetCents, setOrgBudgetCents] = useState('500');
  const [orgColor, setOrgColor] = useState('#4361EE');

  const [projName, setProjName] = useState('');
  const [projDomain, setProjDomain] = useState('');
  const [projCountry, setProjCountry] = useState('AU');
  const [creatingProject, setCreatingProject] = useState(false);
  const [projClient, setProjClient] = useState<string>(NEW_CLIENT);

  const [newCompetitor, setNewCompetitor] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkKeywordText, setBulkKeywordText] = useState('');
  const [bulkStatus, setBulkStatus] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState(
    projects[0]?.id ?? ''
  );

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.normalizedDomain.toLowerCase().includes(q)
    );
  }, [projects, search]);

  const budgetUsd = (budget.budgetMicroUsd / 1_000_000).toFixed(2);
  const spentUsd = (budget.spentMicroUsd / 1_000_000).toFixed(4);
  const utilization = Number(budget.budgetUtilizationPct ?? 0);

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const res = await fetch('/api/admin/organizations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: orgName,
        slug: orgSlug,
        monthlyApiBudgetCents: Number(orgBudgetCents),
        primaryColor: orgColor,
      }),
    });
    if (!res.ok) {
      const data = await res.json();
      setErrorMsg(data.error ?? 'Failed to create organization');
      return;
    }
    setShowOrgModal(false);
    setOrgName('');
    setOrgSlug('');
    router.refresh();
  }

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setCreatingProject(true);
    try {
      const res = await fetch('/api/admin/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // A separate business gets its own client, created together with the project.
          ...(projClient === NEW_CLIENT ? { newClient: true } : { organizationId: projClient }),
          name: projName,
          domain: projDomain,
          targetCountry: projCountry,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error ?? 'Failed to create project');
        return;
      }
      const organizationId: string = data.project?.organizationId ?? projClient;
      if (organizationId !== activeOrg.id) {
        await fetch('/api/admin/active-org', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ organizationId }),
        });
      }
      setShowProjectModal(false);
      setProjName('');
      setProjDomain('');
      router.refresh();
    } finally {
      setCreatingProject(false);
    }
  }

  async function handleAddCompetitor(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedProjectId || !newCompetitor.trim()) return;
    setErrorMsg(null);
    const res = await fetch(
      `/api/agency/projects/${selectedProjectId}/competitors`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ competitorDomain: newCompetitor }),
      }
    );
    if (!res.ok) {
      const data = await res.json();
      setErrorMsg(data.error ?? 'Failed to add competitor');
      return;
    }
    setNewCompetitor('');
    router.refresh();
  }

  async function handleRemoveProject(e: React.FormEvent) {
    e.preventDefault();
    if (!removeTarget) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      const res = await fetch('/api/admin/projects', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: removeTarget.id, confirmName: removeConfirm }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRemoveError(data.error ?? 'Could not remove the project');
        return;
      }
      setRemoveTarget(null);
      setRemoveConfirm('');
      router.refresh();
    } finally {
      setRemoving(false);
    }
  }

  async function handleDeleteCompetitor(projectId: string, id: string) {
    await fetch(`/api/agency/projects/${projectId}/competitors`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    router.refresh();
  }

  async function handleAddKeyword(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedProjectId || !newKeyword.trim()) return;
    setErrorMsg(null);
    const res = await fetch(
      `/api/agency/projects/${selectedProjectId}/keywords`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keyword: newKeyword,
          maxDepth: 20,
          trackFrequency: 'weekly',
        }),
      }
    );
    if (!res.ok) {
      const data = await res.json();
      setErrorMsg(data.error ?? 'Failed to add keyword');
      return;
    }
    setNewKeyword('');
    router.refresh();
  }

  async function handleDeleteKeyword(projectId: string, id: string) {
    await fetch(`/api/agency/projects/${projectId}/keywords`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    router.refresh();
  }

  async function handleBulkImportKeywords(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedProjectId || !bulkKeywordText.trim()) return;
    setErrorMsg(null);
    setBulkStatus(null);
    const res = await fetch(
      `/api/agency/projects/${selectedProjectId}/keywords/import`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: bulkKeywordText }),
      }
    );
    const data = (await res.json()) as {
      insertedCount?: number;
      skippedDuplicates?: number;
      error?: string;
    };
    if (!res.ok) {
      setErrorMsg(data.error ?? 'Bulk keyword import failed');
      return;
    }
    setBulkStatus(
      `Imported ${data.insertedCount ?? 0} keyword(s) (${data.skippedDuplicates ?? 0} duplicates skipped).`
    );
    setBulkKeywordText('');
    setShowBulkImport(false);
    router.refresh();
  }

  const ringStrokeOffset = Math.max(0, 188.5 - (188.5 * Math.min(utilization, 100)) / 100);

  return (
    <AppShell
      mode="agency"
      brandName={activeOrg.name}
      logoUrl={activeOrg.whiteLabelLogoUrl}
      primaryColor="#4361EE"
      user={user}
      organizations={organizations}
      activeOrgId={activeOrg.id}
      defaultProjectId={projects[0]?.id}
      searchQuery={search}
      onSearchChange={setSearch}
    >
      {/* Top 6-Metric KPI Strip */}
      <div className="stat-strip bg-white border border-[#E6E8EC] rounded-2xl px-5 py-4 mb-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Active Projects
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">{projects.length}</span>
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
              Org Scoped
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Monthly Budget
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">${budgetUsd}</span>
            <span className="text-[11px] text-[#6B7280]">cap</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Month Spend
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">${spentUsd}</span>
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
              {utilization}%
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Cache Hits
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">{budget.cacheHitsCount}</span>
            <span className="text-[11px] text-[#059669]">$0 saved</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Tracked Keywords
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">{keywords.length}</span>
            <span className="text-[11px] text-[#6B7280]">Top 20</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Competitors
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">{competitors.length}</span>
            <span className="text-[11px] text-[#6B7280]">tracked</span>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      <InsightsFeed
        key={activeOrg.id}
        endpoint="/api/agency/insights"
        mode="agency"
        title="Insights across projects"
        subtitle={`The most important changes across ${activeOrg.name} projects, from synced data, audits and automations.`}
        showProjectNames
        initialLimit={6}
      />

      {/* 2-Column Bento Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Main Center Workspace (~70%) */}
        <div className="xl:col-span-8 space-y-5">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            {/* Header + Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E6E8EC]">
              <div className="flex items-center gap-2">
                {(
                  [
                    { id: 'projects', label: 'Website Projects' },
                    { id: 'research', label: 'Competitors & Keywords' },
                    ...(user.role === 'agency_super_admin'
                      ? [{ id: 'orgs' as const, label: 'Organizations' }]
                      : []),
                  ] satisfies Array<{
                    id: 'projects' | 'research' | 'orgs';
                    label: string;
                  }>
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      activeTab === tab.id
                        ? 'bg-[#F3F4F6] text-[#111827]'
                        : 'text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {user.role === 'agency_super_admin' && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowOrgModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white border border-[#E6E8EC] text-[#374151] hover:bg-[#F9FAFB] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Org
                  </button>
                  <button
                    type="button"
                    onClick={() => { setErrorMsg(null); setShowOnboardModal(true); }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-[#10B981] text-white hover:bg-[#059669] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Auto-Onboard
                  </button>
                  <button
                    type="button"
                    onClick={() => { setErrorMsg(null); setShowProjectModal(true); }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-[#4361EE] text-white hover:bg-[#3651D4] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Project
                  </button>
                </div>
              )}
            </div>

            {/* Tab 1: Projects List with Inline Expansion */}
            {activeTab === 'projects' && (
              <div className="mt-4 space-y-2.5">
                {filteredProjects.length === 0 ? (
                  <div className="py-10 text-center text-sm text-[#6B7280]">
                    No website projects found in {activeOrg.name}.
                  </div>
                ) : (
                  filteredProjects.map((project) => {
                    const isExpanded = expandedProjectId === project.id;
                    const projComps = competitors.filter(
                      (c) => c.projectId === project.id
                    );
                    const projKws = keywords.filter(
                      (k) => k.projectId === project.id
                    );

                    return (
                      <div
                        key={project.id}
                        className={`rounded-xl border transition-colors ${
                          isExpanded
                            ? 'border-[#4361EE]/50 bg-[#FFFDFC]'
                            : 'border-[#E6E8EC] bg-white hover:bg-[#FAFAFB]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedProjectId(isExpanded ? null : project.id)
                          }
                          className="w-full px-4 py-3 flex items-center justify-between gap-4 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4 text-[#4361EE] shrink-0" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-[#111827] truncate">
                                {project.name}
                              </div>
                              <div className="text-xs text-[#6B7280] truncate">
                                {project.normalizedDomain}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 tabular-nums">
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151]">
                              {project.targetCountry}/{project.targetLanguage}
                            </span>
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
                              ACTIVE
                            </span>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="px-4 pb-4 pt-2 border-t border-[#F3F4F6] flex flex-wrap items-center justify-between gap-4">
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                              <div>
                                <div className="text-[#6B7280]">Competitors</div>
                                <div className="font-medium tabular-nums mt-0.5">
                                  {projComps.length} / 5 tracked
                                </div>
                              </div>
                              <div>
                                <div className="text-[#6B7280]">Keywords</div>
                                <div className="font-medium tabular-nums mt-0.5">
                                  {projKws.length} tracked (depth 20)
                                </div>
                              </div>
                              <div>
                                <div className="text-[#6B7280]">Domain URL</div>
                                <div className="font-medium mt-0.5 truncate max-w-[180px]">
                                  {project.domain}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <Link
                                href={`/agency/projects/${project.id}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB]"
                              >
                                <span>Open Dashboard</span>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </Link>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedProjectId(project.id);
                                  setActiveTab('research');
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white border border-[#E6E8EC] text-[#374151] hover:bg-[#F9FAFB] cursor-pointer"
                              >
                                <span>Keywords</span>
                              </button>
                              {user.role === 'agency_super_admin' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRemoveTarget({ id: project.id, name: project.name });
                                    setRemoveConfirm('');
                                    setRemoveError(null);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white border border-[#FECACA] text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer"
                                >
                                  <span>Remove</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Tab 2: Competitors & Tracked Keywords */}
            {activeTab === 'research' && (
              <div className="mt-4 space-y-5">
                <div className="flex items-center gap-3">
                  <label
                    htmlFor="project-select"
                    className="text-xs font-medium text-[#6B7280]"
                  >
                    Project:
                  </label>
                  <Select
                    id="project-select"
                    ariaLabel="Project"
                    value={selectedProjectId}
                    onChange={setSelectedProjectId}
                    options={projects.map((p) => ({
                      value: p.id,
                      label: `${p.name} (${p.normalizedDomain})`,
                    }))}
                    size="sm"
                    className="min-w-[220px] max-w-full"
                    buttonClassName="font-medium"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Competitors */}
                  <div className="border border-[#E6E8EC] rounded-xl p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] mb-3">
                      Competitors (up to 5)
                    </h3>
                    <form onSubmit={handleAddCompetitor} className="flex gap-2 mb-3">
                      <input
                        type="text"
                        value={newCompetitor}
                        onChange={(e) => setNewCompetitor(e.target.value)}
                        placeholder="competitor.com"
                        className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] cursor-pointer"
                      >
                        Add
                      </button>
                    </form>
                    <ul className="space-y-1.5 text-xs">
                      {competitors
                        .filter((c) => c.projectId === selectedProjectId)
                        .map((c) => (
                          <li
                            key={c.id}
                            className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#F9FAFB]"
                          >
                            <span className="flex items-center gap-1.5">
                              <Globe className="w-3.5 h-3.5 text-[#6B7280]" />
                              {c.normalizedDomain}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteCompetitor(c.projectId, c.id)
                              }
                              className="text-[#9CA3AF] hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </li>
                        ))}
                    </ul>
                  </div>

                  {/* Tracked Keywords */}
                  <div className="border border-[#E6E8EC] rounded-xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                        Tracked keywords (top 20)
                      </h3>
                      {selectedProjectId && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setShowBulkImport((s) => !s)}
                            className="px-2 py-1 rounded-lg border border-[#E6E8EC] bg-white hover:bg-[#F9FAFB] text-[11px] font-medium text-[#374151] cursor-pointer"
                          >
                            {showBulkImport ? 'Close Import' : 'Bulk Import'}
                          </button>
                          <a
                            href={`/api/agency/projects/${selectedProjectId}/export?type=keywords`}
                            className="px-2 py-1 rounded-lg border border-[#E6E8EC] bg-white hover:bg-[#F9FAFB] text-[11px] font-medium text-[#374151]"
                          >
                            Export CSV
                          </a>
                        </div>
                      )}
                    </div>
                    {bulkStatus && (
                      <div className="mb-2.5 px-2.5 py-1.5 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] text-[#065F46]">
                        {bulkStatus}
                      </div>
                    )}
                    {showBulkImport && (
                      <form onSubmit={handleBulkImportKeywords} className="mb-3 space-y-2">
                        <textarea
                          rows={4}
                          value={bulkKeywordText}
                          onChange={(e) => setBulkKeywordText(e.target.value)}
                          placeholder="Paste one keyword per line or CSV column (max 500)..."
                          className="w-full px-3 py-2 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
                        />
                        <button
                          type="submit"
                          className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] cursor-pointer"
                        >
                          Import Keywords
                        </button>
                      </form>
                    )}
                    <form onSubmit={handleAddKeyword} className="flex gap-2 mb-3">
                      <input
                        type="text"
                        value={newKeyword}
                        onChange={(e) => setNewKeyword(e.target.value)}
                        placeholder="target seo keyword"
                        className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] cursor-pointer"
                      >
                        Track
                      </button>
                    </form>
                    <ul className="space-y-1.5 text-xs">
                      {keywords
                        .filter((k) => k.projectId === selectedProjectId)
                        .map((k) => (
                          <li
                            key={k.id}
                            className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[#F9FAFB]"
                          >
                            <span>
                              {k.keyword}{' '}
                              <span className="text-[#6B7280] tabular-nums">
                                ({k.country} · d{k.maxDepth})
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteKeyword(k.projectId, k.id)
                              }
                              className="text-[#9CA3AF] hover:text-[#B91C1C] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </li>
                        ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {/* Tab 3: Organizations (Super Admin) */}
            {activeTab === 'orgs' && user.role === 'agency_super_admin' && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
                      <th className="py-2 font-medium">Organization</th>
                      <th className="py-2 font-medium">Slug</th>
                      <th className="py-2 font-medium">Monthly Cap</th>
                      <th className="py-2 font-medium">Primary Color</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3F4F6] tabular-nums">
                    {organizations.map((org) => (
                      <tr key={org.id}>
                        <td className="py-2.5 font-medium">{org.name}</td>
                        <td className="py-2.5 text-[#6B7280]">{org.slug}</td>
                        <td className="py-2.5">
                          ${(org.monthlyApiBudgetCents / 100).toFixed(2)}/mo
                        </td>
                        <td className="py-2.5 flex items-center gap-2">
                          <span
                            className="w-3.5 h-3.5 rounded-full inline-block border border-[#E6E8EC]"
                            style={{ backgroundColor: org.primaryColor }}
                          />
                          {org.primaryColor}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right Rail Bento Cards (~30%) */}
        <div className="xl:col-span-4 space-y-5">
          {/* API budget Card */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-[#111827]">
                API budget
              </h2>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#6B7280]">
                UTC Month
              </span>
            </div>

            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <div className="text-2xl font-semibold tabular-nums">
                  ${spentUsd}
                </div>
                <div className="text-xs text-[#6B7280] tabular-nums">
                  of ${budgetUsd} monthly limit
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
                    stroke="#4361EE"
                    strokeWidth="6"
                    strokeDasharray="188.5"
                    strokeDashoffset={ringStrokeOffset}
                    strokeLinecap="round"
                  />
                </svg>
                <span className="absolute text-xs font-semibold tabular-nums">
                  {Math.round(utilization)}%
                </span>
              </div>
            </div>

            <div className="space-y-2 pt-3 border-t border-[#F3F4F6] text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-[#6B7280]">Global Cache Hits</span>
                <span className="font-medium">{budget.cacheHitsCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#6B7280]">Paid API Calls</span>
                <span className="font-medium">{budget.paidCallsCount}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#6B7280]">Remaining Allowance</span>
                <span className="font-medium text-[#059669]">
                  ${(budget.remainingMicroUsd / 1_000_000).toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          {/* Cost & RBAC Guardrail Card */}
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-2">
              <ShieldAlert className="w-4 h-4 text-[#4361EE]" />
              <h2 className="text-sm font-semibold text-[#111827]">
                Access &amp; spend limits
              </h2>
            </div>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              Every organization is strictly isolated via database row-level
              security. Client roles are read-only with $0 paid API allowance.
            </p>
          </div>
        </div>
      </div>

      {/* Modal: Create Organization */}
      {showOrgModal && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-md p-6">
            <h3 className="text-base font-semibold mb-4">
              New client organization
            </h3>
            <form onSubmit={handleCreateOrg} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Organization Name
                </label>
                <input
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="Acme Corp"
                  className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Slug
                </label>
                <input
                  required
                  value={orgSlug}
                  onChange={(e) => setOrgSlug(e.target.value)}
                  placeholder="acme-corp"
                  className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Budget Cap (cents)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={orgBudgetCents}
                    onChange={(e) => setOrgBudgetCents(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    White-Label Hex
                  </label>
                  <input
                    type="text"
                    required
                    value={orgColor}
                    onChange={(e) => setOrgColor(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOrgModal(false)}
                  className="px-4 py-2 text-xs font-medium rounded-xl border border-[#E6E8EC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium rounded-xl bg-[#4361EE] text-white cursor-pointer"
                >
                  Create Organization
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Create Project */}
      {removeTarget && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
          <div role="dialog" aria-modal="true" aria-labelledby="remove-project-title" className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-md p-6">
            <h3 id="remove-project-title" className="text-base font-semibold mb-2">
              Remove {removeTarget.name}?
            </h3>
            <p className="text-xs text-[#4B5563] mb-4">
              This permanently deletes the project and all its audits, reports, keywords, competitors and history. It cannot be undone.
              Spend records are kept so the monthly budget stays correct. If this is the client&apos;s only website and the client has no
              logins or spend yet, the empty client is removed too.
            </p>
            <form onSubmit={handleRemoveProject} className="space-y-3">
              {removeError && (
                <div role="alert" className="px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                  {removeError}
                </div>
              )}
              <div>
                <label htmlFor="remove-confirm" className="block text-xs font-medium text-[#374151] mb-1">
                  Type <span className="font-semibold">{removeTarget.name}</span> to confirm
                </label>
                <input
                  id="remove-confirm"
                  value={removeConfirm}
                  onChange={(e) => setRemoveConfirm(e.target.value)}
                  autoComplete="off"
                  className="w-full px-3 py-2 text-sm bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl focus:outline-none focus:border-[#4361EE]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRemoveTarget(null)}
                  className="px-4 py-2 text-xs font-medium rounded-xl border border-[#E6E8EC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={removing || removeConfirm.trim().toLowerCase() !== removeTarget.name.trim().toLowerCase()}
                  className="px-4 py-2 text-xs font-medium rounded-xl bg-[#B91C1C] text-white cursor-pointer disabled:opacity-50"
                >
                  {removing ? 'Removing…' : 'Remove project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showProjectModal && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl w-full max-w-md p-6">
            <h3 className="text-base font-semibold mb-4">
              New website project
            </h3>
            <form onSubmit={handleCreateProject} className="space-y-3">
              {errorMsg && (
                <div role="alert" className="px-3 py-2 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                  {errorMsg}
                </div>
              )}
              <div>
                <span className="block text-xs font-medium text-[#374151] mb-1">Client</span>
                <Select
                  value={projClient}
                  onChange={setProjClient}
                  ariaLabel="Client"
                  className="w-full"
                  options={[
                    { value: NEW_CLIENT, label: '+ New client (a separate business)' },
                    ...organizations.map((o) => ({ value: o.id, label: `Add to ${o.name}` })),
                  ]}
                />
                <p className="text-[11px] text-[#6B7280] mt-1">
                  {projClient === NEW_CLIENT
                    ? 'Creates a client named after the project, with its own data, budget and client logins.'
                    : 'Use this for another site owned by the same business.'}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Project Name
                </label>
                <input
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="Main Marketing Site"
                  className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Domain URL
                </label>
                <input
                  required
                  value={projDomain}
                  onChange={(e) => setProjDomain(e.target.value)}
                  placeholder="https://example.com"
                  className="w-full px-3 py-2 text-sm border border-[#E6E8EC] rounded-xl"
                />
              </div>
              <div>
                <label htmlFor="proj-country" className="block text-xs font-medium text-[#374151] mb-1">
                  Target country
                </label>
                <CountryCombobox id="proj-country" value={projCountry} onChange={setProjCountry} />
                <p className="text-[11px] text-[#6B7280] mt-1">
                  The market you want to rank in. Rank checks, keyword ideas and the local grid search from this country.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowProjectModal(false);
                    setErrorMsg(null);
                  }}
                  className="px-4 py-2 text-xs font-medium rounded-xl border border-[#E6E8EC] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingProject}
                  className="px-4 py-2 text-xs font-medium rounded-xl bg-[#4361EE] text-white cursor-pointer disabled:opacity-60"
                >
                  {creatingProject ? 'Creating…' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <AutoOnboardModal
        open={showOnboardModal}
        organizationId={activeOrg.id}
        organizationName={activeOrg.name}
        onClose={() => setShowOnboardModal(false)}
        onSuccess={() => router.refresh()}
      />
    </AppShell>
  );
}
