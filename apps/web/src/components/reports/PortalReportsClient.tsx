'use client';

import Link from 'next/link';
import { ArrowLeft, Download, FileText } from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import type { AppRole } from '@seo/db/schema';

export interface PortalPublishedReportItem {
  id: string;
  projectId: string;
  title: string;
  periodStart: string;
  periodEnd: string;
  aiExecutiveSummary: string;
  publishedAt: string | null;
  hasPdf: boolean;
  metricsSnapshotJson: {
    headline?: string;
    keyWinsBullets?: string[];
    nextMonthPrioritiesBullets?: string[];
    gscDeltas?: {
      clicks?: number;
      impressions?: number;
      avgPosition?: number;
    };
    siteHealth?: {
      healthScore?: number | null;
      geoScore?: number | null;
    };
  };
}

interface PortalReportsClientProps {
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
  };
  reports: PortalPublishedReportItem[];
}

export function PortalReportsClient({
  user,
  organization,
  project,
  reports,
}: PortalReportsClientProps) {
  const accent = organization.primaryColor || '#E85D3F';

  return (
    <AppShell
      mode="portal"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor={accent}
      user={user}
      activeOrgId={organization.id}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-3">
          <Link
            href={`/portal/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-[#E6E8EC] text-xs font-medium text-[#374151] hover:bg-[#F9FAFB] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Overview
          </Link>
          <div>
            <h1 className="text-base font-semibold text-[#111827]">
              {project.name} — Published Reports
            </h1>
            <p className="text-xs text-[#6B7280]">{project.domain}</p>
          </div>
        </div>

        <div className="inline-flex rounded-xl bg-white border border-[#E6E8EC] p-0.5 text-xs">
          <Link
            href={`/portal/projects/${project.id}`}
            className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Overview
          </Link>
          <Link
            href={`/portal/projects/${project.id}/health`}
            className="px-3 py-1 rounded-lg text-[#6B7280] hover:text-[#111827] whitespace-nowrap"
          >
            Site Health
          </Link>
          <Link
            href={`/portal/projects/${project.id}/reports`}
            className="px-3 py-1 rounded-lg bg-[#F3F4F6] text-[#111827] font-medium whitespace-nowrap"
          >
            Reports
          </Link>
        </div>
      </div>

      {reports.length === 0 ? (
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-10 text-center text-sm text-[#6B7280]">
          No published progress reports are available yet for this property.
        </div>
      ) : (
        <div className="space-y-4">
          {reports.map((report) => (
            <article
              key={report.id}
              className="bg-white border border-[#E6E8EC] rounded-2xl p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6E8EC]">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-8 h-8 rounded-full flex items-center justify-center text-white shrink-0"
                    style={{ backgroundColor: accent }}
                  >
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">
                      {report.title}
                    </h2>
                    <div className="text-[11px] text-[#6B7280] tabular-nums">
                      Period: {report.periodStart} → {report.periodEnd}
                      {report.publishedAt
                        ? ` · Published ${report.publishedAt.slice(0, 10)}`
                        : ''}
                    </div>
                  </div>
                </div>

                {report.hasPdf ? (
                  <a
                    href={`/api/portal/reports/${report.id}/download`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-white text-xs font-medium whitespace-nowrap"
                    style={{ backgroundColor: accent }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download PDF</span>
                  </a>
                ) : (
                  <span className="inline-flex items-center px-3 py-1.5 rounded-xl bg-[#F3F4F6] text-[#4B5563] text-xs font-medium whitespace-nowrap">
                    Summary published (PDF pending render)
                  </span>
                )}
              </div>

              {report.metricsSnapshotJson?.headline && (
                <div className="mt-3 text-xs font-semibold text-[#111827]">
                  {report.metricsSnapshotJson.headline}
                </div>
              )}

              <p className="mt-2 text-xs text-[#374151] leading-relaxed whitespace-pre-line">
                {report.aiExecutiveSummary}
              </p>

              {report.metricsSnapshotJson?.keyWinsBullets &&
                report.metricsSnapshotJson.keyWinsBullets.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-[#F3F4F6]">
                    <h3 className="text-xs font-semibold text-[#111827] mb-1.5">
                      Key Highlights
                    </h3>
                    <ul className="list-disc list-inside text-xs text-[#4B5563] space-y-1">
                      {report.metricsSnapshotJson.keyWinsBullets.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                )}
            </article>
          ))}
        </div>
      )}
    </AppShell>
  );
}
