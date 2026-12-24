'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

/**
 * One header for every project page (title, description, primary actions). Section
 * navigation lives in the sidebar only (and its menu on phones), not repeated here.
 */
export const PROJECT_SECTIONS = [
  { slug: '', label: 'Overview' },
  { slug: 'health', label: 'Site Health' },
  { slug: 'competitors', label: 'Keywords' },
  { slug: 'action-plan', label: 'Action Plan' },
  { slug: 'backlinks', label: 'Backlinks' },
  { slug: 'geo', label: 'AI Visibility' },
  { slug: 'briefs', label: 'Content' },
  { slug: 'reports', label: 'Reports' },
] as const;

export type ProjectSectionSlug = (typeof PROJECT_SECTIONS)[number]['slug'];

interface ProjectHeaderProps {
  mode?: 'agency' | 'portal';
  /** Kept for callers; navigation between sections is in the sidebar. */
  projectId: string;
  projectName: string;
  domain?: string | null;
  /** Short section title, e.g. "Site Health". Omit on the overview page. */
  title?: string;
  /** One-line plain description of what this page is for. */
  description?: string;
  /** Primary + secondary actions, right-aligned. Keep to one primary button. */
  actions?: React.ReactNode;
  backHref?: string;
  backLabel?: string;
}

export function ProjectHeader({
  mode = 'agency',
  projectName,
  domain,
  title,
  description,
  actions,
  backHref,
  backLabel = 'All projects',
}: ProjectHeaderProps) {
  const resolvedBackHref = backHref ?? (mode === 'agency' ? '/agency' : '/portal');

  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href={resolvedBackHref}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6B7280] hover:text-[#111827] mb-1"
          >
            <ArrowLeft className="w-3 h-3" />
            {backLabel}
          </Link>
          <h1 className="text-lg font-semibold text-[#111827] leading-tight truncate">
            {title ? (
              <>
                <span className="text-[#6B7280] font-medium">{projectName}</span>
                <span className="text-[#D1D5DB] mx-1.5">/</span>
                {title}
              </>
            ) : (
              projectName
            )}
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5 truncate">
            {description ?? domain}
          </p>
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
        )}
      </div>

    </div>
  );
}
