'use client';

import Link from 'next/link';
import {
  Activity,
  BarChart3,
  Bot,
  CircleCheck,
  Gauge,
  Globe2,
  KeyRound,
  Link2,
  MousePointerClick,
  Eye,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Hash,
  ListChecks,
} from 'lucide-react';
import type { ProjectOverviewData } from '@/lib/project-overview';
import { stableDate, stableNumber } from '@/lib/stable-format';
import { CountUp, ScoreRing, scoreColor } from '@/components/ui/motion';

/**
 * Overview dashboard (docs/16 §4), laid out like the agreed Dribbble references:
 * 1) Site Health ring · Website Speed rows · Authority badge
 * 2) Key metrics · Backlinks · Top keywords (rows with value chips, "Last scan" dates)
 * 3) Two tile panels: Search performance · Site audit
 * Everything here is free data already synced for the project.
 */
export function OverviewHero({ data, mode }: { data: ProjectOverviewData; mode: 'agency' | 'portal' }) {
  const base = `/${mode}/projects/${data.project.id}`;
  const agency = mode === 'agency';
  const k = data.kpis;
  const health = data.health ?? null;
  const speed = data.speed ?? null;
  const opr = k.clientOpenPageRank;
  const geo = data.geoVisibility;
  const pos = Number(k.avgPosition28d) || 0;
  const prevPos = Number(k.prevAvgPosition28d) || 0;
  const posDelta = pos && prevPos ? Number((pos - prevPos).toFixed(1)) : null;
  const lastGsc = data.dailyTrend[data.dailyTrend.length - 1]?.date ?? null;
  const competitorsTracked = Math.max(0, data.authorityComparison.length - 1);
  const queries = data.topQueries ?? [];

  return (
    <div className="mb-6 space-y-5">
      {/* Row 1 */}
      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4 [&>*:last-child]:md:col-span-2 [&>*:last-child]:2xl:col-span-1">
        <DCard href={`${base}/health`}>
          <CardTitle icon={<CircleCheck className="w-[18px] h-[18px]" />}>Site Health</CardTitle>
          <div className="mt-2 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className=" text-[12.5px] leading-relaxed text-[#4B5563]">
                {health
                  ? 'Your score is based on a formula of 1 to 100. The higher the score the better.'
                  : 'No completed audit yet. Run one on Site Health to get your score.'}
              </p>
              {health && (
                <p className="mt-2 text-[11px] text-[#6B7280]">
                  <span className="text-[#DC2626] font-semibold">{stableNumber(health.criticalCount)}</span> critical ·{' '}
                  <span className="text-[#B45309] font-semibold">{stableNumber(health.warningCount)}</span> warnings
                </p>
              )}
            </div>
            <ScoreRing score={health?.score ?? null} color="#4361EE" size={88} stroke={8} />
          </div>
        </DCard>

        <DCard href={`${base}/health`}>
          <CardTitle icon={<Gauge className="w-[18px] h-[18px]" />}>Website Speed</CardTitle>
          <div className="mt-3 space-y-2">
            <ChipRow label="Desktop Performance" value={speed?.desktop ?? null} tone="score" />
            <ChipRow label="Mobile Performance" value={speed?.mobile ?? null} tone="score" />
          </div>
          {!speed && <p className="mt-2 text-[11px] text-[#9CA3AF]">Run a Lighthouse scan on Site Health to measure speed.</p>}
        </DCard>

        <DCard href={agency ? `${base}/backlinks` : undefined}>
          <CardTitle icon={<ShieldCheck className="w-[18px] h-[18px]" />}>Authority</CardTitle>
          <div className="mt-2 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className=" text-[12.5px] leading-relaxed text-[#4B5563]">
                OpenPageRank from 0 to 10: how strong your domain looks next to your competitors.
              </p>
            </div>
            <AuthorityBadge value={opr} />
          </div>
        </DCard>
      </div>

      {/* Row 2 */}
      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4 [&>*:last-child]:md:col-span-2 [&>*:last-child]:2xl:col-span-1">
        <DCard plain>
          <ScanDate label="Last sync" date={lastGsc} />
          <CardTitle icon={<Activity className="w-[18px] h-[18px]" />}>Key Metrics Overview</CardTitle>
          <div className="mt-3 space-y-2">
            <ChipRow icon={<MousePointerClick className="w-4 h-4 text-[#4361EE]" />} label="Organic clicks" value={k.clicks28d} />
            <ChipRow icon={<Eye className="w-4 h-4 text-[#8B5CF6]" />} label="Impressions" value={k.impressions28d} />
            <ChipRow icon={<TrendingUp className="w-4 h-4 text-[#F59E0B]" />} label="Average position" value={pos || null} decimals />
            <ChipRow icon={<Users className="w-4 h-4 text-[#06B6D4]" />} label="Organic visits (GA4)" value={k.ga4Sessions28d} />
          </div>
        </DCard>

        <DCard plain>
          <ScanDate label="Last scan" date={data.bingBacklinks.snapshotDate} />
          <CardTitle icon={<Link2 className="w-[18px] h-[18px]" />}>Backlinks Overview</CardTitle>
          <div className="mt-3 space-y-2">
            <ChipRow icon={<Link2 className="w-4 h-4 text-[#EF4444]" />} label="Total backlinks" value={data.bingBacklinks.totalLinksCount} />
            <ChipRow icon={<Globe2 className="w-4 h-4 text-[#4361EE]" />} label="Referring domains" value={data.bingBacklinks.referringDomainsCount} />
            <ChipRow icon={<ShieldCheck className="w-4 h-4 text-[#10B981]" />} label="OpenPageRank" value={opr} decimals />
            <ChipRow icon={<KeyRound className="w-4 h-4 text-[#F59E0B]" />} label="Competitors tracked" value={competitorsTracked} />
          </div>
        </DCard>

        <DCard plain>
          <ScanDate label="Last sync" date={lastGsc} />
          <CardTitle icon={<Hash className="w-[18px] h-[18px]" />}>Top Keywords</CardTitle>
          <div className="mt-3 space-y-2">
            {queries.length === 0 ? (
              <p className="text-[12px] text-[#9CA3AF] py-6 text-center">Keywords appear after Search Console syncs.</p>
            ) : (
              queries.map((q) => (
                <ChipRow key={q.query} label={q.query} value={q.clicks} title={`Position ${q.position} · ${q.impressions} impressions`} />
              ))
            )}
          </div>
        </DCard>
      </div>

      {/* Row 3 */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <TilePanel title="Search Performance" icon={<BarChart3 className="w-4 h-4" />}>
          <Tile label="Total Clicks" value={k.clicks28d} delta={k.clicksPctChange} />
          <Tile label="Impressions" value={k.impressions28d} delta={k.impressionsPctChange} />
          <Tile label="Click Rate" value={k.avgCtr28d} suffix="%" decimals hint="28 days" />
        </TilePanel>
        <TilePanel title="Site Audit" icon={<ListChecks className="w-4 h-4" />} href={`${base}/health`}>
          <Tile label="Pages Crawled" value={health?.pagesCrawled ?? null} hint={health?.completedAt ? stableDate(health.completedAt) : undefined} />
          <Tile label="Critical Errors" value={health?.criticalCount ?? null} bad />
          <Tile label="Warnings" value={health?.warningCount ?? null} bad />
        </TilePanel>
      </div>

      {/* Rank move + AI visibility, so nothing from the old strip is lost */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <MiniStat
          icon={<Target className="w-4 h-4" />}
          label="Average position change (28 days)"
          value={posDelta === null ? 'No earlier data' : `${posDelta <= 0 ? '↗ up' : '↘ down'} ${Math.abs(posDelta)} places`}
          good={posDelta === null ? null : posDelta <= 0}
        />
        <MiniStat
          icon={<Bot className="w-4 h-4" />}
          label="AI visibility (share of voice)"
          value={geo.totalChecks > 0 ? `${Math.round(geo.shareOfVoicePct)}% across ${stableNumber(geo.totalMonitors)} prompts` : 'Not tracked yet'}
          good={null}
          href={agency ? `${base}/geo` : undefined}
        />
      </div>
    </div>
  );
}

/* ----------------------------- building blocks ----------------------------- */

function DCard({ href, plain, children }: { href?: string; plain?: boolean; children: React.ReactNode }) {
  const cls = `block bg-white rounded-2xl p-5 min-w-0 border ${plain ? 'border-[#E9ECF5]' : 'border-[#E6E8EC]'}`;
  return href ? (
    <Link href={href} className={`lift ${cls}`}>
      {children}
    </Link>
  ) : (
    <div className={cls}>{children}</div>
  );
}

function CardTitle({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#111C44] tracking-tight">
      <span className="text-[#4361EE] shrink-0">{icon}</span>
      <span>{children}</span>
    </h2>
  );
}

function ScanDate({ label, date }: { label: string; date: string | null }) {
  return (
    <div className="text-[11px] font-medium text-[#4361EE] mb-1">
      {label}: {date ? stableDate(date) : 'not yet'}
    </div>
  );
}

function ChipRow({
  icon,
  label,
  value,
  tone = 'green',
  decimals = false,
  title,
}: {
  icon?: React.ReactNode;
  label: string;
  value: number | null;
  tone?: 'green' | 'score';
  decimals?: boolean;
  title?: string;
}) {
  const text = value === null ? '—' : decimals ? String(Number(value.toFixed(1))) : stableNumber(Math.round(value));
  const chip =
    tone === 'score' && value !== null ? { background: `${scoreColor(value)}1f`, color: scoreColor(value) } : undefined;
  return (
    <div title={title} className="chip-row flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-[12.5px]">
      <span className="flex items-center gap-2.5 min-w-0 text-[#1F2937] font-medium">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span className="value-chip shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums" style={chip}>
        {text}
      </span>
    </div>
  );
}

function AuthorityBadge({ value }: { value: number | null }) {
  return (
    <div className="relative shrink-0 w-[78px] h-[92px]">
      <div
        className="absolute inset-0 bg-gradient-to-b from-[#4361EE] to-[#1E3A8A] shadow-[0_10px_22px_-10px_rgba(30,58,138,0.7)]"
        style={{ clipPath: 'polygon(50% 0, 100% 14%, 100% 72%, 50% 100%, 0 72%, 0 14%)', borderRadius: 14 }}
      />
      <div className="absolute inset-0 flex flex-col items-center justify-center text-white pb-1.5">
        <ShieldCheck className="w-4 h-4 opacity-80 mb-0.5" />
        <span className="text-[26px] font-extrabold leading-none">
          {value === null ? '—' : <CountUp value={value.toFixed(1)} />}
        </span>
        <span className="text-[9px] opacity-75 mt-0.5">of 10</span>
      </div>
    </div>
  );
}

function TilePanel({
  title,
  icon,
  href,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  href?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="flex items-center gap-2 text-[17px] font-bold text-[#111C44] tracking-tight">
          <span className="text-[#4361EE]">{icon}</span>
          {title}
        </h2>
        {href && (
          <Link href={href} className="text-[11px] font-medium text-[#4361EE] hover:underline">
            Details
          </Link>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">{children}</div>
    </div>
  );
}

function Tile({
  label,
  value,
  delta,
  suffix = '',
  decimals = false,
  hint,
  bad = false,
}: {
  label: string;
  value: number | null;
  delta?: number | null;
  suffix?: string;
  decimals?: boolean;
  hint?: string;
  /** A count of problems: a non-zero value is flagged rather than shown as a win. */
  bad?: boolean;
}) {
  const text = value === null ? '—' : `${decimals ? String(Number(value.toFixed(1))) : stableNumber(Math.round(value))}${suffix}`;
  return (
    <div className="tile lift rounded-xl border border-[#E6E8EC] bg-white px-4 pt-3.5 pb-3 min-w-0">
      <div className="text-[13px] font-medium text-[#1F2937] truncate">{label}</div>
      <div className="mt-1 text-[30px] font-bold leading-tight text-[#111C44]">
        {/\d/.test(text) ? <CountUp value={text} /> : text}
      </div>
      <div className="mt-1 min-h-[16px] text-[11px] font-semibold">
        {delta !== undefined && delta !== null ? (
          <span className={delta >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}>
            {delta >= 0 ? '↗' : '↘'} {Math.abs(delta).toFixed(1).replace(/\.0$/, '')}%
          </span>
        ) : bad && value ? (
          <span className="text-[#DC2626]">↗ needs fixing</span>
        ) : (
          <span className="text-[#6B7280] font-medium">{hint ?? ''}</span>
        )}
      </div>
    </div>
  );
}

function MiniStat({
  icon,
  label,
  value,
  good,
  href,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  good: boolean | null;
  href?: string;
}) {
  const body = (
    <>
      <span className="w-9 h-9 rounded-xl bg-[#EEF1FE] text-[#4361EE] flex items-center justify-center shrink-0">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[11px] text-[#6B7280]">{label}</span>
        <span
          className={`block text-sm font-semibold truncate ${
            good === null ? 'text-[#111C44]' : good ? 'text-[#16A34A]' : 'text-[#DC2626]'
          }`}
        >
          {value}
        </span>
      </span>
    </>
  );
  const cls = 'flex items-center gap-3 bg-white border border-[#E6E8EC] rounded-2xl px-4 py-3';
  return href ? (
    <Link href={href} className={`lift ${cls}`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
