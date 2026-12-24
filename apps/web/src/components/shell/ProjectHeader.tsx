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
  const host = (domain ?? '').replace(/^https?:\/\//, '').replace(/\/$/, '');

  return (
    <div className="mb-6">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280] mb-2 min-w-0">
        <Link
          href={resolvedBackHref}
          className="inline-flex items-center gap-1 hover:text-[#4361EE] transition-colors shrink-0"
        >
          <ArrowLeft className="w-3 h-3" />
          {backLabel}
        </Link>
        <span className="text-[#D1D5DB]">/</span>
        <span className="truncate text-[#374151]">{projectName}</span>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] sm:text-2xl font-bold uppercase tracking-tight text-[#111827] leading-tight flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span>{title ?? 'SEO dashboard'}</span>
            {host && (
              <span className="normal-case font-semibold text-[#4361EE] text-lg sm:text-xl truncate max-w-full">
                {host}
              </span>
            )}
          </h1>
          {description && <p className="text-xs text-[#6B7280] mt-1">{description}</p>}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2 max-w-full">{actions}</div>
        )}
      </div>
    </div>
  );
}
