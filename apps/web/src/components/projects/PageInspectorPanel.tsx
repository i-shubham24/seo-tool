'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ImageIcon, LayoutGrid, Link2, Monitor, Palette, PenLine, ScanSearch, Smartphone, Sparkles, Zap } from 'lucide-react';
import { Select } from '@/components/ui/Select';

type Category = 'images' | 'layout' | 'speed' | 'design' | 'writing' | 'slug';
type Severity = 'critical' | 'warning' | 'info';

interface Issue {
  category: Category;
  severity: Severity;
  rule: string;
  title: string;
  fix: string;
  evidence: string[];
  devices: Array<'mobile' | 'desktop'>;
}

interface InspectionRow {
  id: string;
  url: string;
  status: 'ok' | 'error';
  errorMessage: string | null;
  score: number | null;
  categoryScoresJson: Partial<Record<Category, number>>;
  issuesJson: Issue[];
  metricsJson: { title?: string; mobile?: { designChecks?: string }; desktop?: { designChecks?: string } };
  screenshotMobile: string | null;
  screenshotDesktop: string | null;
  aiReviewJson: AiReviewState | null;
  inspectedAt: string;
}

interface AiReview {
  summary: string;
  writing: Array<{ severity: Severity; title: string; fix: string; quote?: string | null }>;
  visual: Array<{ severity: Severity; device: 'mobile' | 'desktop' | 'both'; title: string; fix: string }>;
  suggestions: {
    title: string | null;
    metaDescription: string | null;
    h1: string | null;
    slug: string | null;
    altTexts: Array<{ image: string; alt: string }>;
  };
}

interface AiReviewState {
  status: 'ok' | 'skipped' | 'error';
  reason?: string;
  model?: string;
  costMicroUsd?: number;
  cached?: boolean;
  review?: AiReview;
}

const CATEGORIES: Array<{ id: Category; label: string; icon: typeof ImageIcon }> = [
  { id: 'images', label: 'Images', icon: ImageIcon },
  { id: 'layout', label: 'Layout', icon: LayoutGrid },
  { id: 'speed', label: 'Speed feel', icon: Zap },
  { id: 'design', label: 'Design', icon: Palette },
  { id: 'writing', label: 'Writing', icon: PenLine },
  { id: 'slug', label: 'URLs', icon: Link2 },
];

const SEVERITY_STYLE: Record<Severity, { label: string; className: string }> = {
  critical: { label: 'Fix now', className: 'bg-[#FEE2E2] text-[#B91C1C]' },
  warning: { label: 'Should fix', className: 'bg-[#FEF3C7] text-[#B45309]' },
  info: { label: 'Nice to fix', className: 'bg-[#F3F4F6] text-[#4B5563]' },
};
const SEVERITY_RANK: Record<Severity, number> = { critical: 3, warning: 2, info: 1 };

const card = 'bg-white border border-[#E6E8EC] rounded-2xl p-5';
const btn =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-60 cursor-pointer';

function scoreColor(v: number | null | undefined) {
  if (v === null || v === undefined) return '#9CA3AF';
  if (v >= 85) return '#047857';
  if (v >= 60) return '#B45309';
  return '#B91C1C';
}

function pathOf(url: string) {
  try {
    const u = new URL(url);
    return u.pathname === '/' ? 'Homepage' : decodeURIComponent(u.pathname);
  } catch {
    return url;
  }
}

function IssueItem({ issue }: { issue: Issue }) {
  const [open, setOpen] = useState(false);
  const sev = SEVERITY_STYLE[issue.severity];
  return (
    <li className="py-2.5 border-t border-[#F3F4F6] first:border-t-0">
      <div className="flex items-start gap-2">
        <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium ${sev.className}`}>{sev.label}</span>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-medium text-[#111827]">{issue.title}</div>
          <div className="text-xs text-[#4B5563] mt-0.5">{issue.fix}</div>
          <div className="flex items-center gap-2 mt-1">
            {issue.devices.map((d) => (
              <span key={d} className="inline-flex items-center gap-1 text-[10px] text-[#6B7280]">
                {d === 'mobile' ? <Smartphone className="w-3 h-3" /> : <Monitor className="w-3 h-3" />}
                {d === 'mobile' ? 'Phone' : 'Laptop'}
              </span>
            ))}
            {issue.evidence.length > 0 && (
              <button type="button" onClick={() => setOpen((o) => !o)} className="text-[10px] text-[#4361EE] hover:underline cursor-pointer">
                {open ? 'Hide where' : 'Show where'}
              </button>
            )}
          </div>
          {open && (
            <ul className="mt-1.5 space-y-0.5">
              {issue.evidence.map((e, i) => (
                <li key={i} className="text-[11px] font-mono text-[#6B7280] break-all">
                  {e}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label="Copy suggestion"
      onClick={() => {
        void navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="shrink-0 p-1 rounded-md text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] cursor-pointer"
    >
      {done ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

function AiReviewSection({ state }: { state: AiReviewState }) {
  if (state.status !== 'ok' || !state.review) {
    return (
      <p className="mt-3 text-[11px] text-[#6B7280]">
        AI review {state.status === 'skipped' ? 'skipped' : 'failed'}: {state.reason ?? 'unknown reason'}
      </p>
    );
  }
  const r = state.review;
  const s = r.suggestions;
  const slug = s.slug ? `/${s.slug.replace(/^\/+/, '')}` : null;
  const suggestionRows: Array<[string, string]> = [
    ...(s.title ? [['Title', s.title] as [string, string]] : []),
    ...(s.metaDescription ? [['Meta description', s.metaDescription] as [string, string]] : []),
    ...(s.h1 ? [['Main heading', s.h1] as [string, string]] : []),
    ...(slug ? [['URL', slug] as [string, string]] : []),
    ...s.altTexts.map((a) => [`Alt text · ${a.image}`, a.alt] as [string, string]),
  ];
  const findings = [
    ...r.writing.map((w) => ({ severity: w.severity, title: w.title, fix: w.fix, quote: w.quote ?? null, kind: 'Writing', device: null as string | null })),
    ...r.visual.map((v) => ({
      severity: v.severity,
      title: v.title,
      fix: v.fix,
      quote: null as string | null,
      kind: 'Looks',
      device: v.device === 'both' ? null : v.device === 'mobile' ? 'Phone' : 'Laptop',
    })),
  ].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
  return (
    <div className="mt-4 rounded-xl border border-[#E6E8EC] bg-[#F9FAFB] p-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111827]">
        <Sparkles className="w-3.5 h-3.5 text-[#4361EE]" /> AI review
        <span className="font-normal text-[11px] text-[#9CA3AF]">
          {state.cached ? '· reused, page unchanged' : typeof state.costMicroUsd === 'number' ? `· $${(state.costMicroUsd / 1_000_000).toFixed(4)}` : ''}
        </span>
      </div>
      <p className="text-xs text-[#4B5563] mt-1">{r.summary}</p>
      {findings.length > 0 && (
        <ul className="mt-2">
          {findings.map((f, i) => (
            <li key={i} className="py-2 border-t border-[#E6E8EC] first:border-t-0 flex items-start gap-2">
              <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium ${SEVERITY_STYLE[f.severity].className}`}>
                {SEVERITY_STYLE[f.severity].label}
              </span>
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#111827]">
                  {f.title}
                  <span className="font-normal text-[#9CA3AF]">
                    {' '}
                    · {f.kind}
                    {f.device ? `, ${f.device}` : ''}
                  </span>
                </div>
                {f.quote && <div className="text-[11px] italic text-[#6B7280] mt-0.5">&ldquo;{f.quote}&rdquo;</div>}
                <div className="text-xs text-[#4B5563] mt-0.5">{f.fix}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {suggestionRows.length > 0 && (
        <div className="mt-3">
          <div className="text-[11px] font-semibold text-[#111827] mb-1">Suggested rewrites</div>
          <ul className="space-y-1.5">
            {suggestionRows.map(([label, value], i) => (
              <li key={i} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] text-[#6B7280]">{label}</div>
                  <div className="text-xs text-[#111827] break-words">{value}</div>
                </div>
                <CopyButton text={value} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function PageRow({ row, projectId, mode }: { row: InspectionRow; projectId: string; mode: 'agency' | 'portal' }) {
  const [open, setOpen] = useState(false);
  const issues = [...(row.issuesJson ?? [])].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
  const shotBase =
    mode === 'portal'
      ? `/api/portal/projects/${projectId}/page-check/screenshot`
      : `/api/agency/projects/${projectId}/page-inspector/screenshot`;
  const shot = (file: string | null) => (file ? `${shotBase}?file=${encodeURIComponent(file)}` : null);
  const mobile = shot(row.screenshotMobile);
  const desktop = shot(row.screenshotDesktop);
  const must = issues.filter((i) => i.severity !== 'info').length;

  return (
    <li className="border-t border-[#F3F4F6] first:border-t-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="w-full flex items-center gap-3 py-2.5 text-left cursor-pointer hover:bg-[#F9FAFB] rounded-lg px-1"
      >
        {open ? <ChevronDown className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />}
        <span
          className="w-9 shrink-0 text-center text-sm font-semibold tabular-nums"
          style={{ color: row.status === 'ok' ? scoreColor(row.score) : '#9CA3AF' }}
        >
          {row.status === 'ok' ? row.score : '—'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-[#111827] truncate">{pathOf(row.url)}</span>
          <span className="block text-[11px] text-[#6B7280] truncate">
            {row.status === 'ok'
              ? issues.length === 0
                ? 'No problems found'
                : `${issues.length} ${issues.length === 1 ? 'problem' : 'problems'}${must ? `, ${must} worth fixing first` : ''}`
              : `Could not open: ${row.errorMessage ?? 'unknown error'}`}
          </span>
        </span>
      </button>
      {open && row.status === 'ok' && (
        <div className="pl-14 pr-1 pb-4 grid gap-4 md:grid-cols-[1fr_auto]">
          <div>
            <a href={row.url} target="_blank" rel="noreferrer" className="text-[11px] text-[#4361EE] hover:underline break-all">
              {row.url}
            </a>
            {issues.length ? (
              <ul className="mt-2">
                {issues.map((i) => (
                  <IssueItem key={i.rule} issue={i} />
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[#6B7280] mt-2">This page passed every check.</p>
            )}
            {row.aiReviewJson && <AiReviewSection state={row.aiReviewJson} />}
          </div>
          {(mobile || desktop) && (
            <div className="flex gap-2 items-start">
              {mobile && (
                <a href={mobile} target="_blank" rel="noreferrer" className="block" title="Open the phone screenshot">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={mobile} alt={`Phone view of ${pathOf(row.url)}`} loading="lazy" className="w-[90px] h-[180px] object-cover object-top rounded-lg border border-[#E6E8EC]" />
                  <span className="block text-[10px] text-center text-[#6B7280] mt-1">Phone</span>
                </a>
              )}
              {desktop && (
                <a href={desktop} target="_blank" rel="noreferrer" className="block" title="Open the laptop screenshot">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={desktop} alt={`Laptop view of ${pathOf(row.url)}`} loading="lazy" className="w-[200px] h-[180px] object-cover object-top rounded-lg border border-[#E6E8EC]" />
                  <span className="block text-[10px] text-center text-[#6B7280] mt-1">Laptop</span>
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * Page Inspector (spec 13): one button, one score per page, problems grouped with a
 * one-line fix. Free: runs in the agency's own browser workers. In the client portal
 * (mode 'portal') it is read-only and shows the published batch (spec 14).
 */
export function PageInspectorPanel({ projectId, mode = 'agency' }: { projectId: string; mode?: 'agency' | 'portal' }) {
  const isPortal = mode === 'portal';
  const [pages, setPages] = useState<InspectionRow[]>([]);
  const [running, setRunning] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [count, setCount] = useState('10');
  const [aiOn, setAiOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch(
      isPortal ? `/api/portal/projects/${projectId}/page-check` : `/api/agency/projects/${projectId}/page-inspector`
    );
    if (res.ok) {
      const json = (await res.json()) as { pages: InspectionRow[]; running: boolean };
      setPages(json.pages);
      setRunning(json.running);
    }
    setLoaded(true);
  }, [projectId, isPortal]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [running, load]);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/free-tools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'page_inspect', maxPages: Number(count), aiReview: aiOn }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? 'Could not start the check');
        return;
      }
      setRunning(true);
    } finally {
      setStarting(false);
    }
  }

  const ok = pages.filter((p) => p.status === 'ok');
  const avg = ok.length ? Math.round(ok.reduce((s, p) => s + (p.score ?? 0), 0) / ok.length) : null;
  const catAvg = (c: Category) =>
    ok.length ? Math.round(ok.reduce((s, p) => s + (p.categoryScoresJson?.[c] ?? 100), 0) / ok.length) : null;

  /** The same problem on several pages is shown once, with the number of pages. */
  const topProblems = useMemo(() => {
    const byRule = new Map<string, { issue: Issue; pages: number }>();
    for (const p of ok) {
      for (const i of p.issuesJson ?? []) {
        const prev = byRule.get(i.rule);
        if (!prev) byRule.set(i.rule, { issue: i, pages: 1 });
        else {
          prev.pages += 1;
          if (SEVERITY_RANK[i.severity] > SEVERITY_RANK[prev.issue.severity]) prev.issue = i;
        }
      }
    }
    return [...byRule.values()]
      .sort((a, b) => SEVERITY_RANK[b.issue.severity] * 100 + b.pages - (SEVERITY_RANK[a.issue.severity] * 100 + a.pages))
      .slice(0, 6);
  }, [ok]);

  const sortedPages = [...pages].sort((a, b) => (a.status === 'error' ? 101 : a.score ?? 0) - (b.status === 'error' ? 101 : b.score ?? 0));
  const designUnavailable = ok.length > 0 && ok.every((p) => p.metricsJson?.mobile?.designChecks === 'unavailable');
  const lastRun = pages[0]?.inspectedAt ? new Date(pages[0].inspectedAt) : null;
  const aiRows = ok.filter((p) => p.aiReviewJson);
  const aiCost = aiRows.reduce((sum, p) => sum + (p.aiReviewJson?.costMicroUsd ?? 0), 0);
  const aiDone = aiRows.filter((p) => p.aiReviewJson?.status === 'ok').length;

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-xl">
            <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-2">
              <ScanSearch className="w-4 h-4 text-[#4361EE]" /> Page check
            </h3>
            <p className="text-xs text-[#6B7280] mt-1">
              {isPortal
                ? 'Your key pages, opened on a phone and a laptop like a visitor would, checked for images, layout, speed, design, writing and URLs.'
                : 'Opens your key pages on a phone and a laptop, like a visitor would, and checks images, layout, speed, design and URLs. Free: it runs on our own servers.'}
            </p>
          </div>
          {!isPortal && (
          <div className="flex items-center gap-2">
            <Select
              value={count}
              onChange={(v) => setCount(v)}
              options={[
                { value: '5', label: '5 pages' },
                { value: '10', label: '10 pages' },
                { value: '25', label: '25 pages' },
              ]}
              ariaLabel="How many pages to check"
            />
            <label className="inline-flex items-center gap-1.5 text-xs text-[#374151] cursor-pointer select-none">
              <input type="checkbox" checked={aiOn} onChange={(e) => setAiOn(e.target.checked)} className="accent-[#4361EE]" />
              <Sparkles className="w-3.5 h-3.5 text-[#4361EE]" /> AI review
            </label>
            <button type="button" className={btn} disabled={running || starting} onClick={() => void start()}>
              {running ? 'Checking…' : starting ? 'Starting…' : pages.length ? 'Check again' : 'Check pages'}
            </button>
          </div>
          )}
        </div>
        {aiOn && !isPortal && (
          <p className="mt-3 text-[11px] text-[#6B7280]">
            AI review reads each page&apos;s text and first screen with Gemini and suggests rewrites. It costs about a fifth of a cent a
            page from this client&apos;s monthly budget, and reuses the last review when a page has not changed.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-xs text-[#B91C1C]">
            {error}
          </p>
        )}
        {running && (
          <p className="mt-3 text-xs text-[#6B7280]">
            Checking pages now. It takes about 20 seconds a page; this updates on its own.
          </p>
        )}
        {loaded && !running && pages.length === 0 && (
          <p className="mt-3 text-xs text-[#6B7280]">
            {isPortal ? 'No page check has been published yet.' : 'No check yet. Press Check pages to start.'}
          </p>
        )}
      </div>

      {ok.length > 0 && (
        <div className={card}>
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <div className="text-[11px] text-[#6B7280]">Average page score</div>
              <div className="text-3xl font-semibold tabular-nums" style={{ color: scoreColor(avg) }}>
                {avg}
              </div>
              <div className="text-[11px] text-[#9CA3AF]">
                {ok.length} {ok.length === 1 ? 'page' : 'pages'}
                {lastRun ? ` · ${lastRun.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}
              </div>
              {aiRows.length > 0 && !isPortal && (
                <div className="text-[11px] text-[#9CA3AF]">
                  AI reviewed {aiDone} of {aiRows.length} · ${(aiCost / 1_000_000).toFixed(3)}
                </div>
              )}
            </div>
            <div className="flex-1 grid grid-cols-3 sm:grid-cols-6 gap-3 min-w-[260px]">
              {CATEGORIES.map(({ id, label, icon: Icon }) => {
                const v = catAvg(id);
                return (
                  <div key={id}>
                    <div className="flex items-center gap-1 text-[11px] text-[#6B7280]">
                      <Icon className="w-3 h-3" /> {label}
                    </div>
                    <div className="text-sm font-semibold tabular-nums" style={{ color: scoreColor(v) }}>
                      {v}
                    </div>
                    <div className="h-1 rounded-full bg-[#F3F4F6] mt-1">
                      <div className="h-1 rounded-full" style={{ width: `${v ?? 0}%`, background: scoreColor(v) }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {topProblems.length > 0 && (
            <div className="mt-5">
              <h4 className="text-xs font-semibold text-[#111827]">Fix these first</h4>
              <ul className="mt-1">
                {topProblems.map(({ issue, pages: n }) => (
                  <li key={issue.rule} className="py-2 border-t border-[#F3F4F6] first:border-t-0 flex items-start gap-2">
                    <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-medium ${SEVERITY_STYLE[issue.severity].className}`}>
                      {SEVERITY_STYLE[issue.severity].label}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#111827]">
                        {issue.title.replace(/ \(\d+ places\)$/, '')}
                        <span className="font-normal text-[#6B7280]">
                          {' '}
                          · on {n} {n === 1 ? 'page' : 'pages'}
                        </span>
                      </div>
                      <div className="text-xs text-[#4B5563] mt-0.5">{issue.fix}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {designUnavailable && (
            <p className="mt-3 text-[11px] text-[#9CA3AF]">Design checks were unavailable for this run; the other checks ran normally.</p>
          )}
        </div>
      )}

      {pages.length > 0 && (
        <div className={card}>
          <h4 className="text-xs font-semibold text-[#111827] mb-1">Pages (lowest score first)</h4>
          <ul>
            {sortedPages.map((p) => (
              <PageRow key={p.id} row={p} projectId={projectId} mode={mode} />
            ))}
          </ul>
          {!isPortal && (
            <p className="mt-3 text-[11px] text-[#9CA3AF]">
              Design checks use the open-source Impeccable detector (Apache-2.0); writing checks draw on stop-slop (MIT) and
              LanguageTool. Screenshots are kept for the last 3 runs and for the run published to the client.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
