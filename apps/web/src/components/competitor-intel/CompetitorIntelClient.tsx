'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  BarChart3,
  Crosshair,
  Download,
  FileText,
  LineChart as LineChartIcon,
  PieChart,
  Plus,
  Sparkles,
  Swords,
  Trash2,
  Users,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AppRole } from '@seo/db/schema';
import { AppShell } from '@/components/shell/AppShell';
import { ProjectHeader } from '@/components/shell/ProjectHeader';
import { Select } from '@/components/ui/Select';
import type { CompetitorIntelView } from '@/lib/competitor-intel';
import type { GapBucket } from '@/lib/intel-math';
import {
  Card,
  CsvButton,
  EmptyNote,
  Kpi,
  OutcomeBanner,
  RefreshButton,
  SERIES_COLORS,
  Tabs,
  Updated,
  fmtNum,
  hostOf,
  pathOf,
  useIntelAction,
  usd,
} from '@/components/intel/IntelUi';
import { CompetitorAdsPanel } from './CompetitorAdsPanel';

interface Props {
  user: { name: string; email: string; role: AppRole };
  organization: { id: string; name: string; whiteLabelLogoUrl: string | null; primaryColor: string };
  initialView: CompetitorIntelView;
}

const BUCKET_INFO: Record<GapBucket, { label: string; hint: string }> = {
  missing: { label: 'Missing', hint: 'Every compared competitor ranks, you don’t' },
  untapped: { label: 'Untapped', hint: 'Some competitors rank, you don’t' },
  weak: { label: 'Weak', hint: 'You rank below every competitor' },
  strong: { label: 'Strong', hint: 'You rank above every competitor' },
  shared: { label: 'Shared', hint: 'You rank, mixed against competitors' },
};

const MAX_GAP = 5;

export function CompetitorIntelClient({ user, organization, initialView }: Props) {
  const router = useRouter();
  const [view, setView] = useState(initialView);
  const { project } = view;
  const client = project.normalizedDomain;
  const apiBase = `/api/agency/projects/${project.id}`;
  const { busy, outcome, error, run, setError } = useIntelAction<CompetitorIntelView>(
    `${apiBase}/competitor-intel`,
    setView
  );
  const isSuperAdmin = user.role === 'agency_super_admin';
  const [forceRefresh, setForceRefresh] = useState(false);
  const force = isSuperAdmin && forceRefresh;

  const domains = useMemo(() => [client, ...view.competitors.map((c) => c.domain)], [client, view.competitors]);
  const colorOf = (d: string) => SERIES_COLORS[Math.max(0, domains.indexOf(d)) % SERIES_COLORS.length];

  // ---------------- Competitor set ----------------
  const [newCompetitor, setNewCompetitor] = useState('');
  const [setBusy, setSetBusy] = useState<string | null>(null);

  async function reloadView() {
    const res = await fetch(`${apiBase}/competitor-intel`);
    if (res.ok) setView((await res.json()) as CompetitorIntelView);
    router.refresh();
  }

  async function addCompetitor(domain: string) {
    const d = domain.trim();
    if (!d) return;
    setSetBusy(d);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/competitors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ competitorDomain: d }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? 'Could not add competitor');
        return;
      }
      setNewCompetitor('');
      await reloadView();
    } finally {
      setSetBusy(null);
    }
  }

  async function removeCompetitor(id: string, domain: string) {
    if (!window.confirm(`Stop tracking ${domain} as a competitor?`)) return;
    setSetBusy(id);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/competitors`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setError(json.error ?? 'Could not remove competitor');
        return;
      }
      await reloadView();
    } finally {
      setSetBusy(null);
    }
  }

  // ---------------- Keyword gap ----------------
  const [gapSelection, setGapSelection] = useState<string[]>(
    () => view.competitors.slice(0, MAX_GAP).map((c) => c.domain)
  );
  // Drop competitors that were removed since the selection was made.
  const activeGapSelection = gapSelection.filter((d) => view.competitors.some((c) => c.domain === d));
  const [bucket, setBucket] = useState<GapBucket>('missing');
  const [gapSearch, setGapSearch] = useState('');
  const [tracked, setTracked] = useState<Set<string>>(new Set());

  const gapRows = useMemo(() => {
    const q = gapSearch.trim().toLowerCase();
    return view.gap.rows.filter((r) => r.bucket === bucket && (!q || r.keyword.toLowerCase().includes(q)));
  }, [view.gap.rows, bucket, gapSearch]);

  async function trackKeyword(keyword: string) {
    const res = await fetch(`${apiBase}/keywords`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyword,
        country: project.targetCountry,
        language: project.targetLanguage,
        maxDepth: 20,
        trackFrequency: 'weekly',
      }),
    });
    if (res.ok) setTracked((prev) => new Set(prev).add(keyword));
    else {
      const json = await res.json().catch(() => ({}));
      setError(json.error ?? 'Could not track keyword');
    }
  }

  // ---------------- Top pages / history ----------------
  // Open on a domain that already has paid data, so a refresh never looks empty (docs/17).
  const firstWithData = (have: Record<string, unknown>, preferred: string[]) =>
    preferred.find((d) => d && have[d]) ?? Object.keys(have)[0] ?? preferred[0] ?? client;
  const [pagesDomain, setPagesDomain] = useState(() =>
    firstWithData(view.topPages, [view.competitors[0]?.domain ?? '', client, ...view.competitors.map((c) => c.domain)])
  );
  const [historyDomain, setHistoryDomain] = useState(() =>
    firstWithData(view.history, [client, ...view.competitors.map((c) => c.domain)])
  );
  const pages = view.topPages[pagesDomain];
  const history = view.history[historyDomain];

  const sovMine = view.shareOfVoice.rows.find((r) => r.isClient);
  const opportunities = view.gap.counts.missing + view.gap.counts.untapped;
  const overviewFetched = view.overview.find((o) => o.fetchedAt)?.fetchedAt ?? null;
  const overviewCost = view.costs.overviewPerDomain * domains.length;
  const domainOptions = domains.map((d) => ({ value: d, label: d === client ? `${d} (you)` : d }));
  const sovByDomain = new Map(view.shareOfVoice.rows.map((r) => [r.domain, r]));

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor="#4361EE"
      user={user}
      activeOrgId={organization.id}
    >
      <ProjectHeader
        projectId={project.id}
        projectName={project.name}
        domain={project.domain}
        title="Competitors"
        description="Who you compete with in Google, how much traffic they win, and where they beat you."
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <a
              href={`${apiBase}/competitor-intel/export-docx`}
              download
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#4361EE] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3651D4] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export Playbook (.docx)
            </a>
            {isSuperAdmin && (
              <label className="inline-flex items-center gap-2 text-xs text-[#374151] cursor-pointer">
                <input type="checkbox" checked={forceRefresh} onChange={(e) => setForceRefresh(e.target.checked)} />
                Ignore saved copies (admin)
              </label>
            )}
          </div>
        }
      />

      <div className="stat-strip bg-white border border-[#E6E8EC] rounded-2xl px-5 py-4 mb-5 grid grid-cols-2 lg:grid-cols-4 gap-5">
        <Kpi label="Competitors" value={`${view.competitors.length}`} hint={`of ${view.maxCompetitors} allowed`} />
        <Kpi
          label="Your share of voice"
          value={sovMine && view.shareOfVoice.keywordsCounted > 0 ? `${sovMine.visibility}%` : '—'}
          hint={view.shareOfVoice.keywordsCounted > 0 ? `${view.shareOfVoice.keywordsCounted} tracked keywords` : 'After the next rank check'}
        />
        <Kpi
          label="Keyword opportunities"
          value={view.gap.competitors.length ? fmtNum(opportunities) : '—'}
          hint={view.gap.competitors.length ? 'Missing + untapped' : 'Run a keyword gap'}
        />
        <Kpi
          label="Budget left this month"
          value={usd(view.budget.remainingMicroUsd, 2)}
          hint={`of ${usd(view.budget.budgetMicroUsd, 2)}`}
        />
      </div>

      <OutcomeBanner outcome={outcome} error={error} />

      <div className="space-y-5">
        {/* ---------------- Competitor set ---------------- */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <Card
            className="xl:col-span-5"
            title="Your competitors"
            icon={<Users className="w-4 h-4 text-[#4361EE]" />}
            subtitle="Domains compared everywhere on this page and on Backlinks."
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void addCompetitor(newCompetitor);
              }}
              className="flex gap-2 mb-3"
            >
              <input
                value={newCompetitor}
                onChange={(e) => setNewCompetitor(e.target.value)}
                placeholder="competitor.com"
                aria-label="Competitor domain"
                className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl"
              />
              <button
                type="submit"
                disabled={!newCompetitor.trim() || setBusy !== null}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium bg-white text-[#111827] border border-[#D1D5DB] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>
            {view.competitors.length === 0 ? (
              <EmptyNote>No competitors yet. Add one above or pick from the suggestions.</EmptyNote>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {view.competitors.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F9FAFB]">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: colorOf(c.domain) }} />
                      <span className="font-medium truncate">{c.domain}</span>
                    </span>
                    <button
                      type="button"
                      title={`Stop tracking ${c.domain}`}
                      disabled={setBusy !== null}
                      onClick={() => void removeCompetitor(c.id, c.domain)}
                      className="p-1 rounded-md text-[#9CA3AF] hover:text-[#B91C1C] hover:bg-[#FEF2F2] cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            className="xl:col-span-7"
            title="Suggested competitors"
            icon={<Sparkles className="w-4 h-4 text-[#4361EE]" />}
            subtitle="Free: sites that rank top 10 most often for your tracked keywords. Paid: DataForSEO finds sites sharing the most keywords with you."
            actions={
              <RefreshButton
                label="Find with DataForSEO"
                costMicroUsd={view.costs.discover}
                cached={Boolean(view.suggestions.fromDataForSeo) && !force}
                busy={busy === 'discover'}
                onClick={() => void run('discover', { action: 'discover', forceRefresh: force })}
              />
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wide mb-2">From your rankings · $0</div>
                {view.suggestions.fromSerps.length === 0 ? (
                  <EmptyNote>Shows up after the next daily rank check of your tracked keywords.</EmptyNote>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {view.suggestions.fromSerps.map((s) => (
                      <SuggestionRow
                        key={s.domain}
                        domain={s.domain}
                        detail={`Top 10 for ${s.keywords} keyword${s.keywords === 1 ? '' : 's'} · avg #${s.avgPosition}`}
                        busy={setBusy === s.domain}
                        onAdd={() => void addCompetitor(s.domain)}
                      />
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wide mb-2">
                  From DataForSEO {view.suggestions.fromDataForSeo && <Updated at={view.suggestions.fromDataForSeo.fetchedAt} />}
                </div>
                {!view.suggestions.fromDataForSeo ? (
                  <EmptyNote>Press “Find with DataForSEO” to list sites that share the most keywords with you.</EmptyNote>
                ) : view.suggestions.fromDataForSeo.rows.length === 0 ? (
                  <EmptyNote>No new suggestions: every match is already on your list.</EmptyNote>
                ) : (
                  <ul className="space-y-1.5 text-xs">
                    {view.suggestions.fromDataForSeo.rows.slice(0, 10).map((s) => (
                      <SuggestionRow
                        key={s.domain}
                        domain={s.domain}
                        detail={`${fmtNum(s.sharedKeywords)} shared keywords · ~${fmtNum(s.organic?.etv ?? null)} visits/mo`}
                        busy={setBusy === s.domain}
                        onAdd={() => void addCompetitor(s.domain)}
                      />
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Card>
        </div>

        {/* ---------------- Head to head ---------------- */}
        <Card
          title="Head to head"
          icon={<Swords className="w-4 h-4 text-[#4361EE]" />}
          subtitle="Estimated monthly Google traffic and rankings (DataForSEO), authority (OpenPageRank), links (Backlinks page) and your tracked-keyword share of voice."
          actions={
            <>
              <Updated at={overviewFetched} />
              <RefreshButton
                label="Refresh traffic data"
                costMicroUsd={overviewCost}
                busy={busy === 'overview'}
                primary
                onClick={() => void run('overview', { action: 'overview', forceRefresh: force })}
              />
            </>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[860px]">
              <thead>
                <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
                  <th className="py-2 pr-3 font-medium">Domain</th>
                  <th className="py-2 px-2 font-medium text-right">Est. traffic</th>
                  <th className="py-2 px-2 font-medium text-right">Keywords</th>
                  <th className="py-2 px-2 font-medium text-right">Top 3</th>
                  <th className="py-2 px-2 font-medium text-right">Top 10</th>
                  <th className="py-2 px-2 font-medium text-right">Traffic value</th>
                  <th className="py-2 px-2 font-medium text-right">Moves (30d)</th>
                  <th className="py-2 px-2 font-medium text-right">Authority</th>
                  <th className="py-2 px-2 font-medium text-right">Ref. domains</th>
                  <th className="py-2 pl-2 font-medium text-right">Share of voice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6] tabular-nums">
                {view.overview.map((o) => {
                  const g = o.organic;
                  const sov = sovByDomain.get(o.domain);
                  return (
                    <tr key={o.domain} className={o.isClient ? 'bg-[#4361EE]/[0.08]' : ''}>
                      <td className="py-2 pr-3 font-medium">
                        <span className="inline-flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full" style={{ background: colorOf(o.domain) }} />
                          {o.domain}
                          {o.isClient && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#4361EE] text-white">you</span>}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-semibold">{g ? fmtNum(g.etv) : '—'}</td>
                      <td className="py-2 px-2 text-right">{g ? fmtNum(g.keywords) : '—'}</td>
                      <td className="py-2 px-2 text-right">{g ? fmtNum(g.pos1 + g.pos2to3) : '—'}</td>
                      <td className="py-2 px-2 text-right">{g ? fmtNum(g.pos1 + g.pos2to3 + g.pos4to10) : '—'}</td>
                      <td className="py-2 px-2 text-right">{g ? `$${fmtNum(g.trafficValueUsd)}` : '—'}</td>
                      <td className="py-2 px-2 text-right whitespace-nowrap">
                        {g ? (
                          <>
                            <span className="text-[#059669]">↑{fmtNum(g.isUp + g.isNew)}</span>{' '}
                            <span className="text-[#DC2626]">↓{fmtNum(g.isDown + g.isLost)}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2 px-2 text-right">{o.authority !== null ? o.authority.toFixed(1) : '—'}</td>
                      <td className="py-2 px-2 text-right">{fmtNum(o.referringDomains)}</td>
                      <td className="py-2 pl-2 text-right">
                        {sov && view.shareOfVoice.keywordsCounted > 0 ? `${sov.visibility}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!overviewFetched && (
            <p className="mt-3 text-[11px] text-[#6B7280]">
              Traffic columns fill in after “Refresh traffic data” (~{usd(view.costs.overviewPerDomain)} per domain, saved 30 days).
            </p>
          )}
        </Card>

        {/* ---------------- Share of voice ---------------- */}
        <Card
          title="Share of voice"
          icon={<PieChart className="w-4 h-4 text-[#10B981]" />}
          subtitle={
            view.shareOfVoice.keywordsCounted > 0
              ? `How much of the clicks for your ${view.shareOfVoice.keywordsCounted} tracked keywords each site can expect, from the daily rank checks. 100% = position 1 for every keyword. Free.`
              : 'Free. Built from the daily rank checks of your tracked keywords.'
          }
          actions={view.shareOfVoice.lastChecked ? <span className="text-[11px] text-[#6B7280]">Last check {view.shareOfVoice.lastChecked}</span> : undefined}
        >
          {view.shareOfVoice.keywordsCounted === 0 ? (
            <EmptyNote>
              {view.shareOfVoice.trackedKeywords === 0
                ? 'Track some keywords on the Keywords page first.'
                : 'Competitor positions are saved from the next rank check onwards. Check back tomorrow.'}
            </EmptyNote>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 space-y-2.5">
                {view.shareOfVoice.rows.map((r) => (
                  <div key={r.domain}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className={`truncate ${r.isClient ? 'font-semibold' : ''}`}>{r.domain}</span>
                      <span className="tabular-nums text-[#374151]">
                        {r.visibility}% <span className="text-[#9CA3AF]">· top 10: {r.top10}</span>
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#F3F4F6] overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${Math.min(100, r.visibility)}%`, background: colorOf(r.domain) }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="lg:col-span-7 h-56">
                {view.shareOfVoice.trend.length < 2 ? (
                  <EmptyNote>The trend line appears after two days of checks.</EmptyNote>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={view.shareOfVoice.trend}>
                      <CartesianGrid stroke="var(--chart-grid, #F3F4F6)" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#6B7280' }} tickFormatter={(d: string) => d.slice(5)} />
                      <YAxis tick={{ fontSize: 10, fill: '#6B7280' }} unit="%" width={40} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      {domains.map((d) => (
                        <Line key={d} type="monotone" dataKey={d} stroke={colorOf(d)} strokeWidth={d === client ? 2.5 : 1.5} dot={false} />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>
          )}
        </Card>

        {/* ---------------- Keyword gap ---------------- */}
        <Card
          title="Keyword gap"
          icon={<Crosshair className="w-4 h-4 text-[#4361EE]" />}
          subtitle="Keywords your competitors rank for that you don’t, or where they beat you. Top 100 keywords by search volume per competitor."
          actions={
            <>
              <Updated at={view.gap.fetchedAt} />
              <CsvButton
                filename={`${client}-keyword-gap.csv`}
                rows={view.gap.rows.map((r) => ({
                  keyword: r.keyword,
                  bucket: r.bucket,
                  volume: r.searchVolume ?? '',
                  difficulty: r.keywordDifficulty ?? '',
                  intent: r.intent ?? '',
                  your_position: r.clientPosition ?? '',
                  ...Object.fromEntries(Object.entries(r.competitorPositions).map(([d, p]) => [d, p ?? ''])),
                }))}
              />
              <RefreshButton
                label="Compare keywords"
                costMicroUsd={view.costs.gapPerCompetitor * activeGapSelection.length}
                busy={busy === 'gap'}
                disabled={activeGapSelection.length === 0}
                primary
                onClick={() => void run('gap', { action: 'gap', competitors: activeGapSelection, forceRefresh: force })}
              />
            </>
          }
        >
          {view.competitors.length === 0 ? (
            <EmptyNote>Add competitors above to compare keywords.</EmptyNote>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
                <span className="text-[#6B7280]">Compare with (up to {MAX_GAP}):</span>
                {view.competitors.map((c) => {
                  const on = activeGapSelection.includes(c.domain);
                  return (
                    <label
                      key={c.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border cursor-pointer ${
                        on ? 'border-[#111827] text-[#111827]' : 'border-[#E6E8EC] text-[#6B7280]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={on}
                        onChange={() =>
                          setGapSelection((prev) =>
                            on
                              ? prev.filter((d) => d !== c.domain)
                              : activeGapSelection.length >= MAX_GAP
                                ? prev
                                : [...prev.filter((d) => activeGapSelection.includes(d)), c.domain]
                          )
                        }
                      />
                      <span className="w-2 h-2 rounded-full" style={{ background: colorOf(c.domain) }} />
                      {c.domain}
                    </label>
                  );
                })}
              </div>

              {view.gap.competitors.length === 0 ? (
                <EmptyNote>
                  Press “Compare keywords” (~{usd(view.costs.gapPerCompetitor)} per competitor, saved 30 days).
                </EmptyNote>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                    <Tabs
                      tabs={(Object.keys(BUCKET_INFO) as GapBucket[]).map((b) => ({
                        id: b,
                        label: BUCKET_INFO[b].label,
                        count: view.gap.counts[b],
                      }))}
                      value={bucket}
                      onChange={setBucket}
                    />
                    <input
                      value={gapSearch}
                      onChange={(e) => setGapSearch(e.target.value)}
                      placeholder="Filter keywords"
                      aria-label="Filter keywords"
                      className="px-3 py-1.5 text-xs bg-[#F9FAFB] border border-[#E6E8EC] rounded-xl w-48"
                    />
                  </div>
                  <p className="text-[11px] text-[#6B7280] mb-2">{BUCKET_INFO[bucket].hint}.</p>
                  {gapRows.length === 0 ? (
                    <EmptyNote>No keywords in this group.</EmptyNote>
                  ) : (
                    <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-white">
                          <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
                            <th className="py-2 pr-3 font-medium">Keyword</th>
                            <th className="py-2 px-2 font-medium text-right">Volume</th>
                            <th className="py-2 px-2 font-medium text-right">KD</th>
                            <th className="py-2 px-2 font-medium">Intent</th>
                            <th className="py-2 px-2 font-medium text-right">You</th>
                            {view.gap.competitors.map((c) => (
                              <th key={c} className="py-2 px-2 font-medium text-right max-w-[120px] truncate" title={c}>
                                {c.split('.')[0]}
                              </th>
                            ))}
                            <th className="py-2 pl-2 font-medium text-right">Track</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F3F4F6] tabular-nums">
                          {gapRows.slice(0, 300).map((r) => (
                            <tr key={r.keyword}>
                              <td className="py-2 pr-3 font-medium">{r.keyword}</td>
                              <td className="py-2 px-2 text-right">{fmtNum(r.searchVolume)}</td>
                              <td className="py-2 px-2 text-right">{fmtNum(r.keywordDifficulty)}</td>
                              <td className="py-2 px-2 capitalize text-[#6B7280]">{r.intent ?? '—'}</td>
                              <td className="py-2 px-2 text-right font-semibold">{r.clientPosition ? `#${r.clientPosition}` : '—'}</td>
                              {view.gap.competitors.map((c) => {
                                const p = r.competitorPositions[c];
                                return (
                                  <td key={c} className="py-2 px-2 text-right" style={{ color: p ? colorOf(c) : undefined }}>
                                    {p ? `#${p}` : '—'}
                                  </td>
                                );
                              })}
                              <td className="py-2 pl-2 text-right">
                                <button
                                  type="button"
                                  disabled={tracked.has(r.keyword)}
                                  onClick={() => void trackKeyword(r.keyword)}
                                  className="px-2.5 py-1 rounded-lg border border-[#E6E8EC] text-[11px] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer"
                                >
                                  {tracked.has(r.keyword) ? 'Tracked' : '+ Track'}
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </Card>

        {/* ---------------- Top pages + history ---------------- */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <Card
            title="Top pages"
            icon={<FileText className="w-4 h-4 text-[#4361EE]" />}
            subtitle="The pages that bring a site the most Google traffic."
            actions={
              <RefreshButton
                label={pages ? 'Refresh' : 'Load top pages'}
                costMicroUsd={view.costs.topPages}
                cached={Boolean(pages) && !force}
                busy={busy === 'top_pages'}
                onClick={() => void run('top_pages', { action: 'top_pages', domain: pagesDomain, forceRefresh: force })}
              />
            }
          >
            <Select ariaLabel="Domain for top pages" value={pagesDomain} onChange={setPagesDomain} options={domainOptions} className="mb-3" />
            {!pages ? (
              <EmptyNote>Not loaded yet for {pagesDomain} (~{usd(view.costs.topPages)}, saved 30 days).</EmptyNote>
            ) : pages.rows.length === 0 ? (
              <EmptyNote>DataForSEO has no ranking pages for this domain in {project.targetCountry}.</EmptyNote>
            ) : (
              <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-white">
                    <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
                      <th className="py-2 pr-3 font-medium">Page</th>
                      <th className="py-2 px-2 font-medium text-right">Traffic</th>
                      <th className="py-2 px-2 font-medium text-right">Keywords</th>
                      <th className="py-2 pl-2 font-medium text-right">Top 3</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3F4F6] tabular-nums">
                    {pages.rows.map((p) => (
                      <tr key={p.url}>
                        <td className="py-2 pr-3 max-w-[280px]">
                          <a href={p.url} target="_blank" rel="noreferrer noopener" className="text-[#4361EE] hover:underline truncate block" title={p.url}>
                            {hostOf(p.url) === pagesDomain ? pathOf(p.url) : p.url}
                          </a>
                        </td>
                        <td className="py-2 px-2 text-right font-semibold">{fmtNum(p.etv)}</td>
                        <td className="py-2 px-2 text-right">{fmtNum(p.keywords)}</td>
                        <td className="py-2 pl-2 text-right">{fmtNum(p.top3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card
            title="Traffic history"
            icon={<LineChartIcon className="w-4 h-4 text-[#8B5CF6]" />}
            subtitle="Estimated monthly Google traffic and keywords over the last 12 months."
            actions={
              <RefreshButton
                label={history ? 'Refresh' : 'Load 12 months'}
                costMicroUsd={view.costs.history}
                cached={Boolean(history) && !force}
                busy={busy === 'history'}
                onClick={() => void run('history', { action: 'history', domain: historyDomain, forceRefresh: force })}
              />
            }
          >
            <Select ariaLabel="Domain for traffic history" value={historyDomain} onChange={setHistoryDomain} options={domainOptions} className="mb-3" />
            {!history ? (
              <EmptyNote>
                Not loaded yet for {historyDomain}. This one costs more (~{usd(view.costs.history)}), so it only runs when you press the button.
              </EmptyNote>
            ) : history.points.length === 0 ? (
              <EmptyNote>No history for this domain.</EmptyNote>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={history.points}>
                    <CartesianGrid stroke="var(--chart-grid, #F3F4F6)" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#6B7280' }} />
                    <YAxis yAxisId="t" tick={{ fontSize: 10, fill: '#6B7280' }} width={48} />
                    <YAxis yAxisId="k" orientation="right" tick={{ fontSize: 10, fill: '#6B7280' }} width={40} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line yAxisId="t" type="monotone" dataKey="etv" name="Est. traffic" stroke={colorOf(historyDomain)} strokeWidth={2} dot={false} />
                    <Line yAxisId="k" type="monotone" dataKey="keywords" name="Keywords" stroke="#9CA3AF" strokeWidth={1.5} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>
        </div>

        <CompetitorAdsPanel
          projectId={project.id}
          domains={domains}
          defaultCountry={project.targetCountry}
        />

        <p className="text-[11px] text-[#9CA3AF] flex items-center gap-1.5">
          <BarChart3 className="w-3.5 h-3.5" />
          Paid lookups use DataForSEO ({view.dataForSeoEnv}) and are saved for 30 days and shared, so pressing a button again costs $0 until the saved copy expires.
        </p>
      </div>
    </AppShell>
  );
}

function SuggestionRow({
  domain,
  detail,
  busy,
  onAdd,
}: {
  domain: string;
  detail: string;
  busy: boolean;
  onAdd: () => void;
}) {
  return (
    <li className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F9FAFB]">
      <span className="min-w-0">
        <span className="font-medium block truncate">{domain}</span>
        <span className="text-[11px] text-[#6B7280] block truncate">{detail}</span>
      </span>
      <button
        type="button"
        onClick={onAdd}
        disabled={busy}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E6E8EC] bg-white text-[11px] hover:bg-[#F9FAFB] disabled:opacity-50 cursor-pointer shrink-0"
      >
        <Plus className="w-3 h-3" />
        Add
      </button>
    </li>
  );
}
