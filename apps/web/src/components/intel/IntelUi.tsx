'use client';

/**
 * Shared building blocks for the Competitors page and the advanced Backlinks area (spec 15).
 * Numbers and dates use stable formatting so server and browser render the same text.
 */
import { useState } from 'react';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { stableDate, stableNumber } from '@/lib/stable-format';

export function usd(microUsd: number, digits = 3): string {
  return `$${(microUsd / 1_000_000).toFixed(digits)}`;
}

export function fmtNum(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : stableNumber(Math.round(n));
}

export function fmtDate(iso: string | null | undefined): string {
  return iso ? stableDate(iso.replace(' ', 'T').replace(/ \+00:00$/, 'Z')) : '—';
}

/** Safe date parse for DataForSEO strings like "2026-12-10 08:00:00 +00:00". */
export function fmtDfsDate(raw: string | null | undefined): string {
  if (!raw) return '—';
  const iso = raw.trim().replace(' ', 'T').replace(/\s*\+00:00$/, 'Z');
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? raw.slice(0, 10) : stableDate(d);
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return (u.pathname + u.search) || '/';
  } catch {
    return url;
  }
}

export function Card({
  title,
  icon,
  subtitle,
  actions,
  children,
  className = '',
}: {
  title: string;
  icon?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-white border border-[#E6E8EC] rounded-2xl p-5 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 mb-4 border-b border-[#E6E8EC]">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {icon}
            <h2 className="text-sm font-semibold text-[#111827]">{title}</h2>
          </div>
          {subtitle && <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function RefreshButton({
  label,
  costMicroUsd,
  busy,
  disabled,
  onClick,
  primary = false,
  cached = false,
}: {
  label: string;
  costMicroUsd: number;
  busy: boolean;
  disabled?: boolean;
  onClick: () => void;
  primary?: boolean;
  /** Data already loaded: pressing it only refreshes if the cache has expired. */
  cached?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      title={cached ? 'Uses the saved copy for $0 until it expires' : `Up to ${usd(costMicroUsd)} from this client's budget`}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-50 ${
        primary
          ? 'bg-[#111827] text-white hover:bg-[#1F2937]'
          : 'bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB]'
      }`}
    >
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
      <span>{label}</span>
      <span className={`tabular-nums ${primary ? 'text-white/70' : 'text-[#6B7280]'}`}>
        {cached ? '· saved' : `· ~${usd(costMicroUsd)}`}
      </span>
    </button>
  );
}

export function Kpi({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-[#6B7280] font-medium">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-[#111827] truncate">{value}</div>
      {hint && <div className="text-[11px] text-[#6B7280] mt-0.5 truncate">{hint}</div>}
    </div>
  );
}

export function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="py-6 px-4 text-center text-xs text-[#6B7280] bg-[#F9FAFB] rounded-xl leading-relaxed">
      {children}
    </div>
  );
}

export function Updated({ at }: { at: string | null | undefined }) {
  if (!at) return null;
  return <span className="text-[11px] text-[#6B7280]">Updated {fmtDate(at)}</span>;
}

export interface IntelOutcome {
  fresh: number;
  cached: number;
  costMicroUsd: number;
  errors: string[];
  stopped: boolean;
}

export function OutcomeBanner({ outcome, error }: { outcome: IntelOutcome | null; error: string | null }) {
  if (error) {
    return (
      <div className="mb-4 px-4 py-2.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
        {error}
      </div>
    );
  }
  if (!outcome) return null;
  const ok = outcome.fresh + outcome.cached;
  return (
    <div className="mb-4 space-y-2">
      {ok > 0 && (
        <div className="px-4 py-2.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs text-[#065F46]">
          Loaded {ok} {ok === 1 ? 'result' : 'results'}
          {outcome.cached > 0 ? ` (${outcome.cached} from the saved copy for $0)` : ''}
          {outcome.fresh > 0 ? ` · cost ${usd(outcome.costMicroUsd, 4)}` : ''}.
        </div>
      )}
      {outcome.errors.length > 0 && (
        <div className="px-4 py-2.5 rounded-xl bg-[#FFF7ED] border border-[#FED7AA] text-xs text-[#9A3412] space-y-1">
          {Array.from(new Set(outcome.errors)).map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/** POST an intel action and return { outcome, view } or an error message. */
export function useIntelAction<V>(url: string, onView: (v: V) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<IntelOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(key: string, body: Record<string, unknown>) {
    setBusy(key);
    setError(null);
    setOutcome(null);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? `Request failed (${res.status})`);
        return;
      }
      setOutcome(json.outcome as IntelOutcome);
      if (json.view) onView(json.view as V);
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  }

  return { busy, outcome, error, run, setError };
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function CsvButton({ filename, rows }: { filename: string; rows: Array<Record<string, unknown>> }) {
  return (
    <button
      type="button"
      disabled={rows.length === 0}
      onClick={() => {
        const headers = Object.keys(rows[0] ?? {});
        const lines = [headers.join(','), ...rows.map((r) => headers.map((h) => csvCell(r[h])).join(','))];
        const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);
      }}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#374151] border border-[#E6E8EC] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer"
    >
      <Download className="w-3.5 h-3.5" />
      CSV
    </button>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<{ id: T; label: string; count?: number }>;
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
            value === t.id ? 'bg-[#F3F4F6] text-[#111827]' : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1 tabular-nums text-[#9CA3AF]">{fmtNum(t.count)}</span>}
        </button>
      ))}
    </div>
  );
}

/** Domain colours for charts: you first (accent), then a fixed palette. */
export const SERIES_COLORS = ['#E85D3F', '#4F7CAC', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#14B8A6', '#64748B'];
