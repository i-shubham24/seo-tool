'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Info,
  Loader2,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { Insight, InsightSeverity } from '@/lib/insights/derive';

const SEVERITY_STYLE: Record<
  InsightSeverity,
  { icon: typeof Info; iconClass: string; chip: string; label: string }
> = {
  critical: { icon: AlertOctagon, iconClass: 'text-[#DC2626]', chip: 'bg-[#FEF2F2] text-[#991B1B]', label: 'Needs action' },
  warning: { icon: AlertTriangle, iconClass: 'text-[#D97706]', chip: 'bg-[#FFFBEB] text-[#92400E]', label: 'Watch' },
  positive: { icon: TrendingUp, iconClass: 'text-[#059669]', chip: 'bg-[#ECFDF5] text-[#065F46]', label: 'Win' },
  info: { icon: Info, iconClass: 'text-[#4F7CAC]', chip: 'bg-[#EFF6FF] text-[#1E40AF]', label: 'Update' },
};

/** Portal has fewer sections; anything else lands on the overview. */
const PORTAL_SECTIONS = new Set(['', 'health', 'reports']);

function hrefFor(i: Insight, mode: 'agency' | 'portal', fallbackProjectId?: string) {
  const pid = i.projectId ?? fallbackProjectId;
  if (!pid) return null;
  const [slug = '', query] = i.section.split('?');
  const safeSlug = mode === 'portal' && !PORTAL_SECTIONS.has(slug) ? '' : slug;
  const base = `/${mode}/projects/${pid}${safeSlug ? `/${safeSlug}` : ''}`;
  return query && safeSlug === slug ? `${base}?${query}` : base;
}

function relativeTime(isoDate: string, now: number) {
  const diff = Math.max(0, now - new Date(isoDate).getTime());
  const h = Math.round(diff / 3_600_000);
  if (h < 1) return 'just now';
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d}d ago`;
}

export function InsightsFeed({
  endpoint,
  mode,
  projectId,
  title = 'Insights',
  subtitle,
  showProjectNames = false,
  initialLimit = 5,
}: {
  endpoint: string;
  mode: 'agency' | 'portal';
  projectId?: string;
  title?: string;
  subtitle?: string;
  showProjectNames?: boolean;
  initialLimit?: number;
}) {
  const [items, setItems] = useState<Insight[] | null>(null);
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    fetch(endpoint)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { insights: Insight[] }) => {
        if (!cancelled) setItems(d.insights);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [endpoint]);

  const counts = (items ?? []).reduce<Record<InsightSeverity, number>>(
    (acc, i) => ({ ...acc, [i.severity]: acc[i.severity] + 1 }),
    { critical: 0, warning: 0, positive: 0, info: 0 }
  );
  const visible = expanded ? items ?? [] : (items ?? []).slice(0, initialLimit);

  return (
    <section className="bg-white border border-[#E6E8EC] rounded-2xl p-5 mb-5" aria-label={title}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#E85D3F]" />
            {title}
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            {subtitle ?? 'What changed recently and what needs attention, from your synced data.'}
          </p>
        </div>
        {items && items.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {(['critical', 'warning', 'positive', 'info'] as InsightSeverity[])
              .filter((s) => counts[s] > 0)
              .map((s) => (
                <span key={s} className={`px-2 py-0.5 rounded-full font-medium tabular-nums ${SEVERITY_STYLE[s].chip}`}>
                  {counts[s]} {SEVERITY_STYLE[s].label.toLowerCase()}
                </span>
              ))}
          </div>
        )}
      </div>

      {items === null && !error && (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#6B7280]">
          <Loader2 className="w-4 h-4 animate-spin" /> Checking recent changes…
        </div>
      )}
      {error && <p className="py-4 text-xs text-[#6B7280]">Insights could not be loaded right now.</p>}
      {items && items.length === 0 && (
        <div className="py-5 flex items-center gap-2 text-xs text-[#6B7280]">
          <CheckCircle2 className="w-4 h-4 text-[#059669]" />
          All quiet. Nothing new needs attention.
        </div>
      )}

      {visible.length > 0 && (
        <ul className="divide-y divide-[#F3F4F6]">
          {visible.map((i) => {
            const style = SEVERITY_STYLE[i.severity];
            const Icon = style.icon;
            const href = hrefFor(i, mode, projectId);
            return (
              <li key={`${i.projectId ?? ''}-${i.id}`} className="py-3 flex items-start gap-3">
                <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${style.iconClass}`} aria-label={style.label} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-[#111827] leading-snug">
                    {showProjectNames && i.projectName && (
                      <span className="text-[#6B7280] font-normal">{i.projectName} · </span>
                    )}
                    {i.title}
                  </div>
                  {i.detail && <p className="text-xs text-[#6B7280] mt-0.5 break-words">{i.detail}</p>}
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className="text-[11px] text-[#9CA3AF] tabular-nums">{relativeTime(i.occurredAt, now)}</span>
                  {href && (
                    <Link
                      href={href}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#111827] hover:text-[#E85D3F]"
                    >
                      Open <ArrowRight className="w-3 h-3" />
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {items && items.length > initialLimit && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 text-xs font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
        >
          {expanded ? 'Show less' : `Show ${items.length - initialLimit} more`}
        </button>
      )}
    </section>
  );
}
