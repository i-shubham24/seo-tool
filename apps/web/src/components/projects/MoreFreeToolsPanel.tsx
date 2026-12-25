'use client';

import { useEffect, useState } from 'react';
import { Gauge, Layers, LineChart, SpellCheck, Sparkles, TrendingUp } from 'lucide-react';
import { Select } from '@/components/ui/Select';

type Tab = 'lighthouse' | 'crux' | 'tech' | 'tranco' | 'entities' | 'grammar';

const TABS: Array<{ id: Tab; label: string; icon: typeof Gauge }> = [
  { id: 'lighthouse', label: 'Full-site Lighthouse', icon: Gauge },
  { id: 'crux', label: 'CWV trend', icon: LineChart },
  { id: 'tech', label: 'Tech stack', icon: Layers },
  { id: 'tranco', label: 'Popularity', icon: TrendingUp },
  { id: 'entities', label: 'Entity gap', icon: Sparkles },
  { id: 'grammar', label: 'Grammar check', icon: SpellCheck },
];

const card = 'bg-white border border-[#E6E8EC] rounded-2xl p-5';
const input = 'px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl';
const btn =
  'inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-60 cursor-pointer';

function scoreColor(v: number | null) {
  if (v === null) return '#9CA3AF';
  if (v >= 90) return '#047857';
  if (v >= 50) return '#B45309';
  return '#B91C1C';
}

function Spark({ values, goodMax, label, unit }: { values: Array<number | null>; goodMax: number; label: string; unit: string }) {
  const pts = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (pts.length < 2) return <div className="text-[11px] text-[#9CA3AF]">{label}: no data</div>;
  const w = 220;
  const h = 44;
  const max = Math.max(...pts.map((p) => p.v), goodMax) * 1.1;
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * w;
  const y = (v: number) => h - (v / max) * h;
  const last = pts.at(-1)!.v;
  const first = pts[0]!.v;
  const better = last < first;
  return (
    <div>
      <div className="flex justify-between text-[11px] mb-1">
        <span className="font-medium text-[#111827]">{label}</span>
        <span className="tabular-nums" style={{ color: last <= goodMax ? '#047857' : '#B45309' }}>
          {unit === 'ms' ? `${Math.round(last)} ms` : last.toFixed(2)} {better ? '↓ improving' : last > first ? '↑ worse' : ''}
        </span>
      </div>
      <svg width={w} height={h} className="overflow-visible" aria-label={`${label} trend`}>
        <line x1={0} x2={w} y1={y(goodMax)} y2={y(goodMax)} stroke="#10B981" strokeDasharray="3 3" strokeWidth={1} />
        <path d={pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')} fill="none" stroke="#4361EE" strokeWidth={1.5} />
      </svg>
    </div>
  );
}

interface LighthouseRow {
  id: string;
  url: string;
  status: string;
  errorMessage: string | null;
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
  lcpMs: number | null;
  cls: string | null;
  tbtMs: number | null;
  opportunitiesJson: Array<{ title: string; savingsMs: number }>;
  scannedAt: string;
  formFactor: string;
}

export function MoreFreeToolsPanel({ projectId, defaultDomain }: { projectId: string; defaultDomain: string }) {
  const [tab, setTab] = useState<Tab>('lighthouse');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<Record<string, unknown>>({});

  // Inputs
  const [lhPages, setLhPages] = useState('15');
  const [lhForm, setLhForm] = useState('both');
  const [cruxDomain, setCruxDomain] = useState('');
  const [cruxForm, setCruxForm] = useState('PHONE');
  const [techDomain, setTechDomain] = useState(defaultDomain);
  const [entityKw, setEntityKw] = useState('');
  const [grammarText, setGrammarText] = useState('');
  const [grammarUrl, setGrammarUrl] = useState(`https://${defaultDomain}/`);

  async function run(body: Record<string, unknown>, key: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/agency/projects/${projectId}/free-tools`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? 'Request failed');
        return;
      }
      setData((d) => ({ ...d, [key]: json }));
    } finally {
      setBusy(false);
    }
  }

  async function loadLighthouse() {
    const res = await fetch(`/api/agency/projects/${projectId}/lighthouse`);
    if (res.ok) {
      const json = await res.json();
      setData((d) => ({ ...d, lighthouse: json }));
    }
  }
  useEffect(() => {
    void loadLighthouse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const lh = (data.lighthouse as { pages?: LighthouseRow[] } | undefined)?.pages ?? [];
  const okPages = lh.filter((p) => p.status === 'ok');
  const avg = (k: 'performance' | 'accessibility' | 'bestPractices' | 'seo') => {
    const v = okPages.map((p) => p[k]).filter((x): x is number => x !== null);
    return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
  };

  return (
    <div className={`${card} mt-5`}>
      <h2 className="text-sm font-semibold text-[#111827]">More free tools</h2>
      <p className="text-xs text-[#6B7280] mt-1 mb-4">
        Self-hosted Lighthouse and LanguageTool, plus free Google and research APIs. These cost nothing in paid API spend.
      </p>
      <div className="flex flex-wrap gap-1.5 mb-4">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setError(null);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer border ${
              tab === t.id ? 'bg-[#111827] text-white border-[#111827]' : 'bg-white text-[#374151] border-[#E6E8EC] hover:bg-[#F9FAFB]'
            }`}
          >
            <t.icon className="w-3.5 h-3.5" />
            {t.label}
          </button>
        ))}
      </div>

      {error && <div className="mb-3 px-3 py-2 rounded-xl text-xs bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B]">{error}</div>}

      {tab === 'lighthouse' && (
        <div>
          <p className="text-xs text-[#6B7280] mb-3">
            Runs Google Lighthouse on the homepage and the pages with the most Search Console impressions, using the
            server&apos;s own Chromium (no PageSpeed quota). Takes about 20 seconds per page.
          </p>
          <div className="flex flex-wrap gap-2 mb-3">
            <Select value={lhPages} onChange={setLhPages} size="sm" className="w-32" ariaLabel="Pages" options={['5', '10', '15', '25'].map((v) => ({ value: v, label: `${v} pages` }))} />
            <Select value={lhForm} onChange={setLhForm} size="sm" className="w-40" ariaLabel="Device" options={[{ value: 'both', label: 'Mobile + Desktop' }, { value: 'mobile', label: 'Mobile' }, { value: 'desktop', label: 'Desktop' }]} />
            <button
              type="button"
              disabled={busy}
              className={btn}
              onClick={() => void run({ action: 'lighthouse_scan', maxPages: Number(lhPages), formFactor: lhForm }, 'lhQueued')}
            >
              Scan pages
            </button>
            <button type="button" className="text-xs text-[#4361EE] hover:underline cursor-pointer" onClick={() => void loadLighthouse()}>
              Refresh results
            </button>
          </div>
          {Boolean(data.lhQueued) && (
            <div className="mb-3 px-3 py-2 rounded-xl text-xs bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]">
              Scan queued. Click Refresh results in a few minutes.
            </div>
          )}
          {lh.length === 0 ? (
            <p className="text-xs text-[#6B7280]">No Lighthouse scan yet.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3 tabular-nums">
                {(
                  [
                    ['Performance', avg('performance')],
                    ['Accessibility', avg('accessibility')],
                    ['Best practices', avg('bestPractices')],
                    ['SEO', avg('seo')],
                  ] as const
                ).map(([label, v]) => (
                  <div key={label} className="mini-tile p-3 rounded-xl bg-[#F9FAFB]">
                    <div className="text-[11px] text-[#6B7280]">{label} (avg)</div>
                    <div className="text-lg font-semibold" style={{ color: scoreColor(v) }}>{v ?? '—'}</div>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[11px] text-[#6B7280] border-b border-[#F3F4F6]">
                      <th className="py-2 pr-3 font-medium">Page</th>
                      <th className="py-2 pr-2 font-medium">Perf</th>
                      <th className="py-2 pr-2 font-medium">A11y</th>
                      <th className="py-2 pr-2 font-medium">BP</th>
                      <th className="py-2 pr-2 font-medium">SEO</th>
                      <th className="py-2 pr-2 font-medium">LCP</th>
                      <th className="py-2 pr-2 font-medium">CLS</th>
                      <th className="py-2 font-medium">Biggest fix</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lh.map((p) => (
                      <tr key={p.id} className="border-b border-[#F3F4F6] tabular-nums">
                        <td className="py-2 pr-3 max-w-[220px] truncate" title={p.url}>
                          {p.url.replace(/^https?:\/\/[^/]+/, '') || '/'}
                        </td>
                        {p.status === 'ok' ? (
                          <>
                            {[p.performance, p.accessibility, p.bestPractices, p.seo].map((v, i) => (
                              <td key={i} className="py-2 pr-2 font-semibold" style={{ color: scoreColor(v) }}>{v ?? '—'}</td>
                            ))}
                            <td className="py-2 pr-2">{p.lcpMs !== null ? `${(p.lcpMs / 1000).toFixed(1)}s` : '—'}</td>
                            <td className="py-2 pr-2">{p.cls !== null ? Number(p.cls).toFixed(2) : '—'}</td>
                            <td className="py-2 text-[#4B5563]">
                              {p.opportunitiesJson[0]
                                ? `${p.opportunitiesJson[0].title} (−${(p.opportunitiesJson[0].savingsMs / 1000).toFixed(1)}s)`
                                : '—'}
                            </td>
                          </>
                        ) : (
                          <td colSpan={7} className="py-2 text-[#B91C1C]">{p.errorMessage ?? 'Failed'}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="text-[10px] text-[#9CA3AF] mt-2">
                {lh[0]?.formFactor} · scanned {new Date(lh[0]!.scannedAt).toLocaleString()}
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'crux' && (
        <div>
          <p className="text-xs text-[#6B7280] mb-3">
            Six months of real Chrome-user Core Web Vitals (CrUX History). Sites with little traffic have no CrUX data;
            compare against a bigger competitor.
          </p>
          <div className="flex flex-wrap gap-2 mb-3">
            <input value={cruxDomain} onChange={(e) => setCruxDomain(e.target.value)} placeholder={`${defaultDomain} (leave blank) or competitor.com`} className={`${input} w-72`} />
            <Select value={cruxForm} onChange={setCruxForm} size="sm" className="w-28" ariaLabel="Device" options={[{ value: 'PHONE', label: 'Mobile' }, { value: 'DESKTOP', label: 'Desktop' }]} />
            <button type="button" disabled={busy} className={btn} onClick={() => void run({ action: 'crux_history', formFactor: cruxForm, ...(cruxDomain.trim() ? { domain: cruxDomain.trim() } : {}) }, 'crux')}>
              Load trend
            </button>
          </div>
          {(() => {
            const h = (data.crux as { history?: { available: boolean; target: string; periods: string[]; lcpMs: Array<number | null>; inpMs: Array<number | null>; cls: Array<number | null>; ttfbMs: Array<number | null> } } | undefined)?.history;
            if (!h) return null;
            if (!h.available) return <p className="text-xs text-[#6B7280]">No CrUX data for {h.target}: not enough Chrome users visit it for Google to report.</p>;
            return (
              <div>
                <div className="text-[11px] text-[#6B7280] mb-2">
                  {h.target} · {h.periods[0]} → {h.periods.at(-1)} · dashed line = &ldquo;good&rdquo; threshold
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Spark values={h.lcpMs} goodMax={2500} label="LCP" unit="ms" />
                  <Spark values={h.inpMs} goodMax={200} label="INP" unit="ms" />
                  <Spark values={h.cls} goodMax={0.1} label="CLS" unit="" />
                  <Spark values={h.ttfbMs} goodMax={800} label="TTFB" unit="ms" />
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {tab === 'tech' && (
        <div>
          <p className="text-xs text-[#6B7280] mb-3">Detects a site&apos;s CMS, ecommerce platform, analytics, ad pixels, page builder, SEO plugin, chat and hosting.</p>
          <div className="flex gap-2 mb-3">
            <input value={techDomain} onChange={(e) => setTechDomain(e.target.value)} placeholder="competitor.com" className={`${input} w-72`} />
            <button type="button" disabled={busy} className={btn} onClick={() => void run({ action: 'tech_stack', domain: techDomain }, 'tech')}>
              Detect
            </button>
          </div>
          {(() => {
            const t = data.tech as { url: string; technologies: Array<{ name: string; category: string; evidence: string }> } | undefined;
            if (!t) return null;
            if (t.technologies.length === 0) return <p className="text-xs text-[#6B7280]">Nothing recognised on {t.url}.</p>;
            const groups = t.technologies.reduce<Record<string, typeof t.technologies>>((g, x) => {
              (g[x.category] ??= []).push(x);
              return g;
            }, {});
            return (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {Object.entries(groups).map(([cat, items]) => (
                  <div key={cat} className="p-3 rounded-xl bg-[#F9FAFB]">
                    <div className="text-[11px] text-[#6B7280] mb-1">{cat}</div>
                    {items.map((i) => (
                      <div key={i.name} className="text-xs" title={i.evidence}>
                        <span className="font-medium text-[#111827]">{i.name}</span>
                        <span className="text-[10px] text-[#9CA3AF]"> · {i.evidence}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {tab === 'tranco' && (
        <div>
          <p className="text-xs text-[#6B7280] mb-3">
            Tranco ranks websites worldwide by popularity, combining several traffic sources over 30 days (lower is more
            popular; #1,000,000 and beyond is a small site). Checks this site and every tracked competitor (about 1 second each).
          </p>
          <button type="button" disabled={busy} className={`${btn} mb-3`} onClick={() => void run({ action: 'tranco' }, 'tranco')}>
            {busy ? 'Checking…' : 'Check popularity'}
          </button>
          {(() => {
            const t = data.tranco as { ranks: Array<{ domain: string; rank: number | null; rank30dAgo: number | null; date: string | null }> } | undefined;
            if (!t) return null;
            return (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[11px] text-[#6B7280] border-b border-[#F3F4F6]">
                    <th className="py-2 font-medium">Domain</th>
                    <th className="py-2 font-medium">Global rank</th>
                    <th className="py-2 font-medium">30 days ago</th>
                  </tr>
                </thead>
                <tbody>
                  {[...t.ranks]
                    .sort((a, b) => (a.rank ?? 2e6) - (b.rank ?? 2e6))
                    .map((r) => (
                      <tr key={r.domain} className="border-b border-[#F3F4F6] tabular-nums">
                        <td className="py-2 font-medium">{r.domain}</td>
                        <td className="py-2">{r.rank ? `#${r.rank.toLocaleString()}` : 'Not ranked'}</td>
                        <td className="py-2 text-[#6B7280]">{r.rank30dAgo ? `#${r.rank30dAgo.toLocaleString()}` : '—'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            );
          })()}
        </div>
      )}

      {tab === 'entities' && (
        <div>
          <p className="text-xs text-[#6B7280] mb-3">
            Compares the entities (products, places, concepts) Google&apos;s Natural Language API finds on the top-ranking
            pages with your page, and lists the ones you&apos;re missing. Free tier: 5,000 units a month; one check uses about 50.
          </p>
          <div className="flex gap-2 mb-3">
            <input value={entityKw} onChange={(e) => setEntityKw(e.target.value)} placeholder="Keyword, e.g. truck tail lifts" className={`${input} flex-1`} />
            <button type="button" disabled={busy || entityKw.trim().length < 2} className={btn} onClick={() => void run({ action: 'entity_gap', keyword: entityKw.trim() }, 'entities')}>
              {busy ? 'Analysing…' : 'Find gaps'}
            </button>
          </div>
          {(() => {
            const g = data.entities as { yourUrl: string; analysedCompetitors: number; missing: Array<{ name: string; type: string; competitorPages: number }>; covered: Array<{ name: string }> } | undefined;
            if (!g) return null;
            return (
              <div className="text-xs">
                <div className="text-[11px] text-[#6B7280] mb-2">
                  Your page: {g.yourUrl} · compared with {g.analysedCompetitors} top-ranking pages
                </div>
                <div className="font-medium text-[#111827] mb-1">Missing from your page ({g.missing.length})</div>
                <div className="flex flex-wrap gap-1.5 mb-3">
                  {g.missing.map((m) => (
                    <span key={m.name} className="px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E]" title={`${m.type} · on ${m.competitorPages} competitor pages`}>
                      {m.name} <span className="opacity-60">×{m.competitorPages}</span>
                    </span>
                  ))}
                  {g.missing.length === 0 && <span className="text-[#6B7280]">None. Your page covers the common topics.</span>}
                </div>
                {g.covered.length > 0 && (
                  <>
                    <div className="font-medium text-[#111827] mb-1">Already covered</div>
                    <div className="flex flex-wrap gap-1.5">
                      {g.covered.map((m) => (
                        <span key={m.name} className="px-2 py-0.5 rounded-full bg-[#D1FAE5] text-[#065F46]">{m.name}</span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {tab === 'grammar' && (
        <div>
          <p className="text-xs text-[#6B7280] mb-3">
            Spelling, grammar and style check with the self-hosted LanguageTool, using the project&apos;s English variant
            (Australian spelling for AU). Paste a draft, or check a live page.
          </p>
          <textarea value={grammarText} onChange={(e) => setGrammarText(e.target.value)} rows={5} placeholder="Paste text to check (optional)…" className={`${input} w-full mb-2`} />
          <div className="flex gap-2 mb-3">
            <input value={grammarUrl} onChange={(e) => setGrammarUrl(e.target.value)} placeholder="…or a page URL" className={`${input} flex-1`} />
            <button
              type="button"
              disabled={busy}
              className={btn}
              onClick={() => void run(grammarText.trim() ? { action: 'grammar', text: grammarText } : { action: 'grammar', url: grammarUrl }, 'grammar')}
            >
              {busy ? 'Checking…' : 'Check'}
            </button>
          </div>
          {(() => {
            const g = data.grammar as { language: string; checkedChars: number; issues: Array<{ message: string; kind: string; context: string; highlightOffset: number; highlightLength: number; suggestions: string[] }> } | undefined;
            if (!g) return null;
            return (
              <div className="text-xs">
                <div className="text-[11px] text-[#6B7280] mb-2">
                  {g.issues.length} issue{g.issues.length === 1 ? '' : 's'} · {g.language} · {g.checkedChars.toLocaleString()} characters checked
                </div>
                <ul className="space-y-2">
                  {g.issues.slice(0, 50).map((i, idx) => (
                    <li key={idx} className="p-2.5 rounded-xl bg-[#F9FAFB]">
                      <div className="flex justify-between gap-2">
                        <span className="text-[#111827]">{i.message}</span>
                        <span className="text-[10px] uppercase text-[#9CA3AF]">{i.kind}</span>
                      </div>
                      <div className="text-[#6B7280] mt-1 font-mono text-[11px]">
                        {i.context.slice(0, i.highlightOffset)}
                        <mark className="bg-[#FDE68A] text-[#111827] px-0.5 rounded">{i.context.slice(i.highlightOffset, i.highlightOffset + i.highlightLength)}</mark>
                        {i.context.slice(i.highlightOffset + i.highlightLength)}
                      </div>
                      {i.suggestions.length > 0 && <div className="mt-1 text-[#047857]">Suggest: {i.suggestions.join(', ')}</div>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
