'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';

/**
 * One header + section tab bar for every agency project page, so the section
 * names, order and primary-action placement are identical everywhere.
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

const PORTAL_SECTIONS = [
  { slug: '', label: 'Overview' },
  { slug: 'health', label: 'Site Health' },
  { slug: 'reports', label: 'Reports' },
] as const;

export type ProjectSectionSlug = (typeof PROJECT_SECTIONS)[number]['slug'];

interface ProjectHeaderProps {
  mode?: 'agency' | 'portal';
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
  projectId,
  projectName,
  domain,
  title,
  description,
  actions,
  backHref,
  backLabel = 'All projects',
}: ProjectHeaderProps) {
  const pathname = usePathname();
  const base = `/${mode}/projects/${projectId}`;
  const sections = mode === 'agency' ? PROJECT_SECTIONS : PORTAL_SECTIONS;
  const resolvedBackHref = backHref ?? (mode === 'agency' ? '/agency' : '/portal');
  const rest = pathname.startsWith(base) ? pathname.slice(base.length).replace(/^\//, '') : '';
  const activeSlug = rest.split('/')[0] ?? '';

  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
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

      <nav
        aria-label="Project sections"
        className="flex max-w-full overflow-x-auto no-scrollbar border-b border-[#E6E8EC] -mx-1 px-1"
      >
        {sections.map((s) => {
          const href = s.slug ? `${base}/${s.slug}` : base;
          const active = s.slug === activeSlug;
          return (
            <Link
              key={s.slug || 'overview'}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`relative px-3 py-2 text-[13px] whitespace-nowrap transition-colors ${
                active
                  ? 'text-[#111827] font-semibold after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-[#E85D3F]'
                  : 'text-[#6B7280] hover:text-[#111827] font-medium'
              }`}
            >
              {s.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
