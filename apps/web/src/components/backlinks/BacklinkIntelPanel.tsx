'use client';

import { useMemo, useState } from 'react';
import { Anchor, ArrowDownRight, ArrowUpRight, FileStack, Link2, ShieldAlert, Target, TrendingUp, Trophy } from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BacklinkIntelView } from '@/lib/backlink-intel';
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
  fmtDfsDate,
  fmtNum,
  pathOf,
  useIntelAction,
  usd,
} from '@/components/intel/IntelUi';

type ProfileTab = 'domains' | 'new' | 'lost' | 'anchors' | 'pages';

function spamBadge(score: number) {
  if (score >= 60) return 'bg-[#FEF2F2] text-[#B91C1C]';
  if (score >= 30) return 'bg-[#FFF7ED] text-[#C2410C]';
  return 'bg-[#ECFDF5] text-[#047857]';
}

export function BacklinkIntelPanel({
  projectId,
  clientDomain,
  competitorCount,
  initialView,
  isSuperAdmin,
}: {
  projectId: string;
  clientDomain: string;
  competitorCount: number;
  initialView: BacklinkIntelView;
  isSuperAdmin: boolean;
}) {
  const [view, setView] = useState(initialView);
  const { busy, outcome, error, run } = useIntelAction<BacklinkIntelView>(
    `/api/agency/projects/${projectId}/backlink-intel`,
    setView
  );
  const [forceRefresh, setForceRefresh] = useState(false);
  const force = isSuperAdmin && forceRefresh;
  const [tab, setTab] = useState<ProfileTab>('domains');
  const [oppMin, setOppMin] = useState(1);

  const s = view.profile.summary;
  const hasProfile = Boolean(s);
  const lastMonth = view.profile.history[view.profile.history.length - 1];
  const opportunities = useMemo(
    () => view.opportunities.rows.filter((r) => r.linksTo.length >= oppMin),
    [view.opportunities.rows, oppMin]
  );
  const compareFetched = view.comparison.find((c) => !c.isClient && c.fetchedAt)?.fetchedAt ?? null;
  const maxRd = Math.max(1, ...view.comparison.map((c) => c.summary?.referringDomains ?? 0));
  const brandish = clientDomain.split('.')[0]?.toLowerCase() ?? '';

  return (
    <div className="space-y-5 mb-5">
      <OutcomeBanner outcome={outcome} error={error} />

      {/* ---------------- Profile KPIs ---------------- */}
      <Card
        title="Backlink profile"
        icon={<Link2 className="w-4 h-4 text-[#E85D3F]" />}
        subtitle={`Every site linking to ${clientDomain}, from DataForSEO's link index. Saved for 14 days after each refresh.`}
        actions={
          <>
            {isSuperAdmin && (
              <label className="inline-flex items-center gap-2 text-[11px] text-[#374151] cursor-pointer">
                <input type="checkbox" checked={forceRefresh} onChange={(e) => setForceRefresh(e.target.checked)} />
                Ignore saved copies
              </label>
            )}
            <Updated at={view.profile.fetchedAt} />
            <RefreshButton
              label={hasProfile ? 'Refresh profile' : 'Load backlink profile'}
              costMicroUsd={view.costs.profile}
              busy={busy === 'profile'}
              primary
              onClick={() => void run('profile', { action: 'profile', forceRefresh: force })}
            />
          </>
        }
      >
        {!s ? (
          <EmptyNote>
            Press “Load backlink profile” (~{usd(view.costs.profile)}) for domain rank, referring domains, new and lost links,
            anchors and your most-linked pages.
          </EmptyNote>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-5 mb-5">
              <Kpi label="Domain rank" value={`${s.rank}`} hint="out of 100" />
              <Kpi label="Referring domains" value={fmtNum(s.referringDomains)} hint={lastMonth ? `+${lastMonth.newReferringDomains} / −${lastMonth.lostReferringDomains} last month` : undefined} />
              <Kpi label="Backlinks" value={fmtNum(s.backlinks)} />
              <Kpi label="Dofollow domains" value={`${s.dofollowShare}%`} />
              <Kpi label="Referring IPs" value={fmtNum(s.referringIps)} hint={`${fmtNum(s.referringSubnets)} subnets`} />
              <Kpi label="Broken backlinks" value={fmtNum(s.brokenBacklinks)} hint={`to ${fmtNum(s.brokenPages)} pages`} />
              <Kpi
                label="Spam score"
                value={<span className={`text-sm px-2 py-0.5 rounded-full ${spamBadge(s.spamScore)}`}>{s.spamScore}</span>}
                hint="0 = clean"
              />
              <Kpi label="First seen" value={<span className="text-sm">{fmtDfsDate(s.firstSeen)}</span>} />
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-8">
                <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wide mb-2 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" /> Referring domains over 12 months
                </div>
                {view.profile.history.length < 2 ? (
                  <EmptyNote>Not enough history yet.</EmptyNote>
                ) : (
                  <div className="h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={view.profile.history}>
                        <CartesianGrid stroke="var(--chart-grid, #F3F4F6)" vertical={false} />
                        <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#6B7280' }} />
                        <YAxis yAxisId="rd" tick={{ fontSize: 10, fill: '#6B7280' }} width={44} />
                        <YAxis yAxisId="nl" orientation="right" tick={{ fontSize: 10, fill: '#6B7280' }} width={36} />
                        <Tooltip />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Bar yAxisId="nl" dataKey="newReferringDomains" name="New domains" fill="#10B981" radius={[3, 3, 0, 0]} />
                        <Bar yAxisId="nl" dataKey="lostReferringDomains" name="Lost domains" fill="#F87171" radius={[3, 3, 0, 0]} />
                        <Line yAxisId="rd" type="monotone" dataKey="referringDomains" name="Referring domains" stroke="#E85D3F" strokeWidth={2} dot={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
              <div className="xl:col-span-4 grid grid-cols-2 gap-4 content-start">
                <Breakdown title="Top countries" rows={s.topCountries} />
                <Breakdown title="Top TLDs" rows={s.topTlds} />
                <Breakdown title="Link types" rows={s.linkTypes} />
                <Breakdown title="Site types" rows={s.platformTypes} />
              </div>
            </div>
          </>
        )}
      </Card>

      {/* ---------------- Detail tabs ---------------- */}
      {hasProfile && (
        <Card
          title="Link details"
          icon={<FileStack className="w-4 h-4 text-[#4F7CAC]" />}
          actions={
            <Tabs
              tabs={[
                { id: 'domains', label: 'Referring domains', count: view.profile.referringDomains?.total },
                { id: 'new', label: 'New links', count: view.profile.newLinks.length },
                { id: 'lost', label: 'Lost domains', count: view.profile.lostDomains?.rows.length },
                { id: 'anchors', label: 'Anchors', count: view.profile.anchors.length },
                { id: 'pages', label: 'Top linked pages', count: view.profile.pages.length },
              ]}
              value={tab}
              onChange={setTab}
            />
          }
        >
          <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
            {tab === 'domains' && (
              <SimpleTable
                empty="No referring domains found."
                head={['Domain', 'Rank', 'Backlinks', 'Dofollow', 'First seen', 'Spam']}
                rows={(view.profile.referringDomains?.rows ?? []).map((r) => [
                  <span key="d" className="font-medium">{r.domain}</span>,
                  r.rank,
                  fmtNum(r.backlinks),
                  r.dofollow ? 'Yes' : 'No',
                  fmtDfsDate(r.firstSeen),
                  <span key="s" className={`px-1.5 py-0.5 rounded-md ${spamBadge(r.spamScore)}`}>{r.spamScore}</span>,
                ])}
              />
            )}
            {tab === 'new' && (
              <SimpleTable
                empty="No new links found."
                head={['From', 'Anchor', 'To', 'Domain rank', 'Type', 'Found']}
                rows={view.profile.newLinks.map((l) => [
                  <a key="f" href={l.urlFrom} target="_blank" rel="noreferrer noopener nofollow" className="text-[#4F7CAC] hover:underline block max-w-[260px] truncate" title={l.urlFrom}>
                    {l.domainFrom}
                    <span className="text-[#9CA3AF]">{pathOf(l.urlFrom)}</span>
                  </a>,
                  <span key="a" className="block max-w-[180px] truncate" title={l.anchor}>{l.anchor || '(no text)'}</span>,
                  <span key="t" className="block max-w-[160px] truncate text-[#6B7280]" title={l.urlTo}>{pathOf(l.urlTo)}</span>,
                  l.domainFromRank,
                  <span key="ty" className="whitespace-nowrap">
                    {l.linkType}
                    {l.dofollow ? '' : ' · nofollow'}
                  </span>,
                  fmtDfsDate(l.firstSeen),
                ])}
              />
            )}
            {tab === 'lost' && (
              <SimpleTable
                empty="No lost referring domains recently."
                head={['Domain', 'Rank', 'Backlinks', 'First seen', 'Lost']}
                rows={(view.profile.lostDomains?.rows ?? []).map((r) => [
                  <span key="d" className="font-medium inline-flex items-center gap-1">
                    <ArrowDownRight className="w-3 h-3 text-[#DC2626]" />
                    {r.domain}
                  </span>,
                  r.rank,
                  fmtNum(r.backlinks),
                  fmtDfsDate(r.firstSeen),
                  fmtDfsDate(r.lostDate),
                ])}
              />
            )}
            {tab === 'anchors' && (
              <SimpleTable
                empty="No anchors found."
                head={['Anchor text', 'Referring domains', 'Backlinks', 'Dofollow', 'Kind']}
                rows={view.profile.anchors.map((a) => {
                  const text = a.anchor.toLowerCase();
                  const kind = !text
                    ? 'Empty / image'
                    : /^https?:\/\/|www\.|\.[a-z]{2,}(\/|$)/.test(text)
                      ? 'Naked URL'
                      : brandish && text.includes(brandish)
                        ? 'Branded'
                        : /^(click here|here|read more|website|visit|link|this)$/.test(text)
                          ? 'Generic'
                          : 'Keyword';
                  return [
                    <span key="a" className="font-medium block max-w-[300px] truncate" title={a.anchor}>{a.anchor || '(no text)'}</span>,
                    fmtNum(a.referringDomains),
                    fmtNum(a.backlinks),
                    `${a.dofollowShare}%`,
                    kind,
                  ];
                })}
              />
            )}
            {tab === 'pages' && (
              <SimpleTable
                empty="No linked pages found."
                head={['Page', 'Referring domains', 'Backlinks', 'Broken links in']}
                rows={view.profile.pages.map((p) => [
                  <a key="p" href={p.url} target="_blank" rel="noreferrer noopener" className="text-[#4F7CAC] hover:underline block max-w-[360px] truncate" title={p.url}>
                    {pathOf(p.url)}
                  </a>,
                  fmtNum(p.referringDomains),
                  fmtNum(p.backlinks),
                  p.brokenBacklinks > 0 ? <span key="b" className="text-[#C2410C]">{fmtNum(p.brokenBacklinks)}</span> : '0',
                ])}
              />
            )}
          </div>
        </Card>
      )}

      {/* ---------------- Competitor comparison + opportunities ---------------- */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <Card
          className="xl:col-span-5"
          title="You vs competitors"
          icon={<Trophy className="w-4 h-4 text-[#F59E0B]" />}
          subtitle="Link strength side by side."
          actions={
            <>
              <Updated at={compareFetched} />
              <RefreshButton
                label="Compare"
                costMicroUsd={view.costs.comparePerCompetitor * competitorCount}
                busy={busy === 'compare'}
                disabled={competitorCount === 0}
                onClick={() => void run('compare', { action: 'compare', forceRefresh: force })}
              />
            </>
          }
        >
          {competitorCount === 0 ? (
            <EmptyNote>Add competitors on the Competitors page first.</EmptyNote>
          ) : (
            <div className="space-y-3">
              {view.comparison.map((c, i) => (
                <div key={c.domain}>
                  <div className="flex items-center justify-between text-xs mb-1 gap-2">
                    <span className={`truncate ${c.isClient ? 'font-semibold' : ''}`}>
                      {c.domain}
                      {c.isClient && ' (you)'}
                    </span>
                    <span className="tabular-nums text-[#6B7280] whitespace-nowrap">
                      {c.summary
                        ? `rank ${c.summary.rank} · ${fmtNum(c.summary.referringDomains)} domains · ${c.summary.dofollowShare}% dofollow`
                        : 'not loaded'}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#F3F4F6] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${c.summary ? Math.max(2, (c.summary.referringDomains / maxRd) * 100) : 0}%`,
                        background: SERIES_COLORS[i % SERIES_COLORS.length],
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card
          className="xl:col-span-7"
          title="Link opportunities"
          icon={<Target className="w-4 h-4 text-[#10B981]" />}
          subtitle="Sites that link to your competitors but not to you: the warmest outreach targets. Sites linking to several competitors come first."
          actions={
            <>
              <Updated at={view.opportunities.fetchedAt} />
              <CsvButton
                filename={`${clientDomain}-link-opportunities.csv`}
                rows={opportunities.map((o) => ({
                  domain: o.domain,
                  domain_rank: o.rank,
                  spam_score: o.spamScore,
                  links_to: o.linksTo.join(' '),
                  competitors_linked: o.linksTo.length,
                }))}
              />
              <RefreshButton
                label="Find opportunities"
                costMicroUsd={view.costs.opportunitiesPerCompetitor * Math.min(competitorCount, 10)}
                busy={busy === 'opportunities'}
                disabled={competitorCount === 0}
                primary
                onClick={() => void run('opportunities', { action: 'opportunities', forceRefresh: force })}
              />
            </>
          }
        >
          {view.opportunities.competitorsChecked.length === 0 ? (
            <EmptyNote>
              Press “Find opportunities” (~{usd(view.costs.opportunitiesPerCompetitor)} per competitor) to list the top sites
              linking to each competitor that don’t link to you.
            </EmptyNote>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 mb-3 text-xs">
                <span className="text-[#6B7280]">Links to at least</span>
                {[1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setOppMin(n)}
                    className={`px-2.5 py-1 rounded-full border cursor-pointer ${
                      oppMin === n ? 'border-[#111827] text-[#111827]' : 'border-[#E6E8EC] text-[#6B7280]'
                    }`}
                  >
                    {n} competitor{n === 1 ? '' : 's'}
                  </button>
                ))}
                <span className="text-[#9CA3AF] ml-auto">{fmtNum(opportunities.length)} sites</span>
              </div>
              <div className="overflow-x-auto max-h-[440px] overflow-y-auto">
                <SimpleTable
                  empty="No sites match this filter."
                  head={['Site', 'Domain rank', 'Spam', 'Links to']}
                  rows={opportunities.slice(0, 300).map((o) => [
                    <a key="d" href={`https://${o.domain}`} target="_blank" rel="noreferrer noopener nofollow" className="font-medium text-[#4F7CAC] hover:underline inline-flex items-center gap-1">
                      {o.domain}
                      <ArrowUpRight className="w-3 h-3" />
                    </a>,
                    o.rank,
                    <span key="s" className={`px-1.5 py-0.5 rounded-md ${spamBadge(o.spamScore)}`}>{o.spamScore}</span>,
                    <span key="l" className="text-[#6B7280]">{o.linksTo.join(', ')}</span>,
                  ])}
                />
              </div>
              <p className="mt-2 text-[11px] text-[#9CA3AF] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" /> Skip sites with a high spam score; they can hurt more than help.
              </p>
            </>
          )}
        </Card>
      </div>

      <p className="text-[11px] text-[#9CA3AF] flex items-center gap-1.5">
        <Anchor className="w-3.5 h-3.5" /> Free tools below use Common Crawl and Bing data at $0.
      </p>
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows: Array<{ key: string; count: number }> }) {
  const total = rows.reduce((s, r) => s + r.count, 0) || 1;
  return (
    <div>
      <div className="text-[11px] font-semibold text-[#6B7280] uppercase tracking-wide mb-1.5">{title}</div>
      {rows.length === 0 ? (
        <div className="text-[11px] text-[#9CA3AF]">—</div>
      ) : (
        <ul className="space-y-1">
          {rows.slice(0, 5).map((r) => (
            <li key={r.key} className="flex items-center justify-between text-[11px] gap-2">
              <span className="truncate">{r.key}</span>
              <span className="tabular-nums text-[#6B7280]">{Math.round((r.count / total) * 100)}%</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (rows.length === 0) return <EmptyNote>{empty}</EmptyNote>;
  return (
    <table className="w-full text-left text-xs">
      <thead className="sticky top-0 bg-white">
        <tr className="border-b border-[#E6E8EC] text-[#6B7280]">
          {head.map((h, i) => (
            <th key={h} className={`py-2 font-medium ${i === 0 ? 'pr-3' : 'px-2'}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-[#F3F4F6] tabular-nums">
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((cell, j) => (
              <td key={j} className={`py-2 ${j === 0 ? 'pr-3' : 'px-2'}`}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
