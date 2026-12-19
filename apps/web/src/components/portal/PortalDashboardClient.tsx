'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, FileText, Globe, ShieldCheck } from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import type { AppRole } from '@seo/db/schema';

interface PortalProject {
  id: string;
  name: string;
  domain: string;
  normalizedDomain: string;
  targetCountry: string;
  targetLanguage: string;
}

interface PortalReport {
  id: string;
  projectId: string;
  title: string;
  periodStart: string;
  periodEnd: string;
  aiExecutiveSummary: string;
  hasPdf?: boolean;
}

interface PortalDashboardClientProps {
  user: { name: string; email: string; role: AppRole };
  organization: {
    id: string;
    name: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
  };
  projects: PortalProject[];
  reports: PortalReport[];
}

export function PortalDashboardClient({
  user,
  organization,
  projects,
  reports,
}: PortalDashboardClientProps) {
  const [search, setSearch] = useState('');
  const primaryColor = organization.primaryColor || '#E85D3F';

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.normalizedDomain.toLowerCase().includes(q)
    );
  }, [projects, search]);

  return (
    <AppShell
      mode="portal"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor={primaryColor}
      user={user}
      activeOrgId={organization.id}
      defaultProjectId={projects[0]?.id}
      searchQuery={search}
      onSearchChange={setSearch}
    >
      {/* Top KPI Strip (Read-Only Client Metrics) */}
      <div className="bg-white border border-[#E6E8EC] rounded-2xl px-5 py-4 mb-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Visible Properties
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">{projects.length}</span>
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
              Verified
            </span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Published Reports
          </div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            <span className="text-xl font-semibold">{reports.length}</span>
            <span className="text-[11px] text-[#6B7280]">ready</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Sync Cadence
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-semibold">Nightly</span>
            <span className="text-[11px] text-[#6B7280]">GSC + GA4</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-[#6B7280] font-medium">
            Portal Access
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            <span className="text-xl font-semibold whitespace-nowrap">Read-Only</span>
            <span className="text-[11px] text-[#6B7280] whitespace-nowrap">RLS Isolated</span>
          </div>
        </div>
      </div>

      {/* Main Bento Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 space-y-5">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#E6E8EC]">
              <h2 className="text-sm font-semibold text-[#111827]">
                Assigned Website Properties
              </h2>
              <span className="text-xs text-[#6B7280]">
                {filteredProjects.length} active
              </span>
            </div>

            <div className="mt-4 space-y-2.5">
              {filteredProjects.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#6B7280]">
                  No website properties assigned to your account.
                </div>
              ) : (
                filteredProjects.map((project) => (
                  <Link
                    key={project.id}
                    href={`/portal/projects/${project.id}`}
                    className="flex items-center justify-between px-4 py-3 rounded-xl border border-[#E6E8EC] bg-white hover:bg-[#FAFAFB] transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-8 h-8 rounded-full flex items-center justify-center text-white shrink-0"
                        style={{ backgroundColor: primaryColor }}
                      >
                        <Globe className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#111827] truncate">
                          {project.name}
                        </div>
                        <div className="text-xs text-[#6B7280] truncate">
                          {project.domain}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151] tabular-nums">
                        {project.targetCountry}/{project.targetLanguage}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669]">
                        SYNCED
                      </span>
                      <ArrowUpRight className="w-4 h-4 text-[#9CA3AF]" />
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Right Rail: Published Reports */}
        <div className="xl:col-span-4 space-y-5">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <FileText className="w-4 h-4" style={{ color: primaryColor }} />
              <h2 className="text-sm font-semibold text-[#111827]">
                Published Progress Reports
              </h2>
            </div>

            {reports.length === 0 ? (
              <p className="text-xs text-[#6B7280]">
                No published monthly reports yet. Your agency team will publish
                your executive summary here.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {reports.map((report) => (
                  <li
                    key={report.id}
                    className="p-3 rounded-xl border border-[#E6E8EC] bg-[#FAFAFB]"
                  >
                    <div className="text-xs font-semibold text-[#111827]">
                      {report.title}
                    </div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5 tabular-nums">
                      {report.periodStart} → {report.periodEnd}
                    </div>
                    <p className="text-xs text-[#4B5563] mt-1.5 line-clamp-2">
                      {report.aiExecutiveSummary}
                    </p>
                    <div className="mt-2 flex items-center gap-3 text-[11px] font-medium">
                      <Link
                        href={`/portal/projects/${report.projectId}/reports`}
                        className="hover:underline"
                        style={{ color: primaryColor }}
                      >
                        View Archive
                      </Link>
                      {report.hasPdf ? (
                        <a
                          href={`/api/portal/reports/${report.id}/download`}
                          className="text-[#374151] hover:underline"
                        >
                          Download PDF
                        </a>
                      ) : (
                        <span className="text-[#9CA3AF]">Summary published</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-2">
              <ShieldCheck className="w-4 h-4" style={{ color: primaryColor }} />
              <h2 className="text-sm font-semibold text-[#111827]">
                White-Label Client Portal
              </h2>
            </div>
            <p className="text-xs text-[#6B7280] leading-relaxed">
              Showing pre-synced analytics and published executive snapshots for{' '}
              <span className="font-medium text-[#111827]">
                {organization.name}
              </span>
              .
            </p>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
