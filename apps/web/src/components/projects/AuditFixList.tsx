'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Loader2, Wrench } from 'lucide-react';
import type { SiteHealthFix } from '@/lib/site-health';

const SEV = {
  critical: { label: 'Critical', chip: 'bg-[#FEF2F2] text-[#991B1B]', when: 'Fix this week' },
  warning: { label: 'Warning', chip: 'bg-[#FFFBEB] text-[#92400E]', when: 'Fix this month' },
  info: { label: 'Info', chip: 'bg-[#EFF6FF] text-[#1E40AF]', when: 'Info / Optional' },
} as const;

function label(category: string) {
  return category.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/**
 * Actionable audit view: one card per problem with the crawler's recommended solution
 * and the affected pages. Reads stored results only ($0).
 */
export function AuditFixList({
  projectId,
  mode = 'portal',
  refreshKey,
  canExport = true,
}: {
  projectId: string;
  /** Agency reads live results; the portal reads the published audit (spec 14). */
  mode?: 'agency' | 'portal';
  refreshKey?: string | null;
  canExport?: boolean;
}) {
  const [fixes, setFixes] = useState<SiteHealthFix[] | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFixes(null);
    fetch(`/api/${mode}/projects/${projectId}/health/fixes`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { fixes: SiteHealthFix[] }) => {
        if (!cancelled) setFixes(d.fixes);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, refreshKey, mode]);

  if (error) return null;
  if (fixes === null) {
    return (
      <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 text-xs text-[#6B7280] flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading fix list…
      </div>
    );
  }
  if (fixes.length === 0) return null;

  const counts = fixes.reduce<Record<string, number>>((a, f) => ((a[f.severity] = (a[f.severity] ?? 0) + 1), a), {});
  const visible = showAll ? fixes : fixes.slice(0, 8);

  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111827] flex items-center gap-1.5">
            <Wrench className="w-4 h-4 text-[#6B7280]" />
            Fix list ({fixes.length})
          </h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Each problem once, with how to fix it and the pages affected. Critical first.
          </p>
          {canExport && (
            <div className="flex flex-wrap gap-2 mt-2">
              <a
                href={`/api/${mode}/projects/${projectId}/health/report?format=docx`}
                className="inline-flex items-center px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB]"
              >
                Download Word report
              </a>
              <a
                href={`/api/${mode}/projects/${projectId}/health/report?format=html`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB]"
              >
                Printable report (PDF)
              </a>
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {(['critical', 'warning', 'info'] as const)
            .filter((s) => counts[s])
            .map((s) => (
              <span key={s} className={`px-2 py-0.5 rounded-full font-medium tabular-nums ${SEV[s].chip}`}>
                {counts[s]} {SEV[s].label.toLowerCase()}
              </span>
            ))}
        </div>
      </div>

      <ul className="space-y-2">
        {visible.map((f) => {
          const isOpen = open === f.ruleId;
          return (
            <li key={f.ruleId} className="rounded-xl border border-[#E6E8EC]">
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : f.ruleId)}
                aria-expanded={isOpen}
                className="w-full flex items-start gap-3 p-3 text-left cursor-pointer"
              >
                {isOpen ? (
                  <ChevronDown className="w-4 h-4 mt-0.5 text-[#6B7280] shrink-0" />
                ) : (
                  <ChevronRight className="w-4 h-4 mt-0.5 text-[#6B7280] shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-[#111827] leading-snug">{f.title}</div>
                  <div className="text-[11px] text-[#6B7280] mt-0.5">
                    {f.scope} · {label(f.category)} · {f.affectedPages} page{f.affectedPages === 1 ? '' : 's'}
                    {f.newPages > 0 && f.newPages < f.affectedPages ? ` · ${f.newPages} new` : ''}
                  </div>
                </div>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0 ${SEV[f.severity].chip}`}>
                  {SEV[f.severity].label}
                </span>
              </button>
              {isOpen && (
                <div className="px-3 pb-3 pl-10 space-y-2 text-xs">
                  {f.recommendation && (
                    <div className="rounded-lg bg-[#FAFAFB] border border-[#E6E8EC] border-l-4 border-l-[#10B981] p-2.5">
                      <div className="font-semibold text-[#059669] mb-0.5">How to fix · {SEV[f.severity].when}</div>
                      <p className="text-[#111827] whitespace-pre-line">{f.recommendation}</p>
                    </div>
                  )}
                  {f.evidence.length > 0 && (
                    <div>
                      <div className="font-medium text-[#111827] mb-1">Errors found</div>
                      <ul className="space-y-0.5">
                        {f.evidence.map((e) => (
                          <li key={e.label} className="text-[#374151]">
                            {e.label}{' '}
                            <span className="text-[#9CA3AF]">
                              ({e.pages} page{e.pages === 1 ? '' : 's'})
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {f.guidance && (
                    <p className="text-[#374151]">
                      <span className="font-semibold">Action guidance: </span>
                      {f.guidance}
                    </p>
                  )}
                  {f.scope !== 'Page-specific' && (
                    <p className="text-[11px] text-[#6B7280] italic">
                      {f.scope} fix: one shared code change resolves every affected page.
                    </p>
                  )}
                  {f.description && <p className="text-[#6B7280]">{f.description}</p>}
                  <div>
                    <div className="font-medium text-[#111827] mb-1">Affected pages</div>
                    <ul className="space-y-0.5 max-h-48 overflow-y-auto">
                      {f.sampleUrls.map((u) => (
                        <li key={u}>
                          <a
                            href={u}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[#374151] hover:text-[#E85D3F] break-all"
                          >
                            {u.replace(/^https?:\/\//, '')}
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </li>
                      ))}
                    </ul>
                    {f.affectedPages > f.sampleUrls.length && (
                      <p className="text-[11px] text-[#9CA3AF] mt-1">
                        Showing {f.sampleUrls.length} of {f.affectedPages}. See all in Issues below.
                      </p>
                    )}
                  </div>
                  <p className="text-[10px] text-[#9CA3AF]">Rule: {f.ruleId}</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {fixes.length > 8 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-3 text-xs font-medium text-[#6B7280] hover:text-[#111827] cursor-pointer"
        >
          {showAll ? 'Show fewer' : `Show all ${fixes.length} fixes`}
        </button>
      )}
    </div>
  );
}
