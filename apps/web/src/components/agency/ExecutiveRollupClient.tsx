'use client';

import Link from 'next/link';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, XCircle } from 'lucide-react';
import { AppShell } from '@/components/shell/AppShell';
import { WorldTrafficMap } from '@/components/analytics/WorldTrafficMap';
import type { AppRole } from '@seo/db/schema';

export interface ExecutiveProjectRow {
  id: string;
  name: string;
  orgName: string;
  domain: string;
  country: string;
  clicks28d: number;
  impressions28d: number;
  ga4Sessions28d: number;
  openTasks: number;
  doneTasks: number;
  gscConnected: boolean;
  ga4Connected: boolean;
  bingConnected: boolean;
}

export interface ProviderStatusItem {
  name: string;
  tier: 'Free' | 'AI' | 'Pay-As-You-Go';
  configured: boolean;
  detail: string;
}

export function ExecutiveRollupClient({
  user,
  organization,
  organizations,
  projects,
  totalSpendUsd,
  providerStatus,
}: {
  user: { name: string; email: string; role: AppRole };
  organization: { id: string; name: string; whiteLabelLogoUrl: string | null };
  organizations: Array<{ id: string; name: string; slug: string }>;
  projects: ExecutiveProjectRow[];
  totalSpendUsd: number;
  providerStatus: ProviderStatusItem[];
}) {
  const totalClicks = projects.reduce((s, p) => s + p.clicks28d, 0);
  const totalImpr = projects.reduce((s, p) => s + p.impressions28d, 0);
  const totalSessions = projects.reduce((s, p) => s + p.ga4Sessions28d, 0);
  const totalOpenTasks = projects.reduce((s, p) => s + p.openTasks, 0);
  const totalDoneTasks = projects.reduce((s, p) => s + p.doneTasks, 0);

  const barData = projects.slice(0, 10).map((p) => ({
    name: p.name.length > 16 ? `${p.name.slice(0, 15)}…` : p.name,
    clicks: p.clicks28d,
    impressions: p.impressions28d,
    sessions: p.ga4Sessions28d,
  }));

  const taskPie = [
    { name: 'Done', value: totalDoneTasks, color: '#10B981' },
    { name: 'Open', value: totalOpenTasks, color: '#4361EE' },
  ].filter((x) => x.value > 0);

  const countryMap = new Map<string, { clicks: number; impressions: number; sessions: number }>();
  for (const p of projects) {
    const key = p.country.toUpperCase();
    const prev = countryMap.get(key) ?? { clicks: 0, impressions: 0, sessions: 0 };
    countryMap.set(key, {
      clicks: prev.clicks + p.clicks28d,
      impressions: prev.impressions + p.impressions28d,
      sessions: prev.sessions + p.ga4Sessions28d,
    });
  }
  const mapData = [...countryMap.entries()].map(([code, vals]) => ({
    country: code,
    code,
    ...vals,
  }));

  return (
    <AppShell
      mode="agency"
      brandName={organization.name}
      logoUrl={organization.whiteLabelLogoUrl}
      primaryColor="#4361EE"
      user={user}
      organizations={organizations}
      activeOrgId={organization.id}
      defaultProjectId={projects[0]?.id}
    >
      <div className="space-y-5">
        <div>
          <h1 className="text-[22px] sm:text-2xl font-bold uppercase tracking-tight text-[#111827] leading-tight">
            Executive rollup
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Birds-eye performance, global market footprint, sprint velocity, and integration readiness across every organization.
          </p>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Client Orgs', value: organizations.length },
            { label: 'Active Sites', value: projects.length },
            { label: 'Clicks (28d)', value: totalClicks.toLocaleString() },
            { label: 'Impressions (28d)', value: totalImpr.toLocaleString() },
            { label: 'GA4 Sessions', value: totalSessions.toLocaleString() },
            { label: 'Total API Spend', value: `$${totalSpendUsd.toFixed(4)}` },
          ].map((k) => (
            <div key={k.label} className="tile lift bg-white border border-[#E6E8EC] rounded-xl px-4 pt-3.5 pb-3">
              <div className="text-[12.5px] font-medium text-[#1F2937]">{k.label}</div>
              <div className="mt-1 text-2xl font-bold text-[#111C44] tabular-nums">
                {k.value}
              </div>
            </div>
          ))}
        </div>

        {/* Charts Row */}
        <div className="grid grid-cols-1 [&>*]:min-w-0 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2 bg-white border border-[#E6E8EC] rounded-2xl p-5">
            <h2 className="text-sm font-semibold text-[#111827] mb-3">
              Clicks & impressions by project (28 days)
            </h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 4, right: 12, left: -12, bottom: 8 }}>
                  <CartesianGrid stroke="#F3F4F6" strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#6B7280' }} />
                  <Tooltip />
                  <Bar dataKey="impressions" name="Impressions" fill="#A5B4FC" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="clicks" name="Clicks" fill="#4361EE" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 flex flex-col justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">
                Task completion
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                {totalDoneTasks} done · {totalOpenTasks} open across all clients
              </p>
            </div>
            {taskPie.length > 0 ? (
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={taskPie}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={3}
                    >
                      {taskPie.map((entry, idx) => (
                        <Cell key={idx} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-xs text-[#6B7280] py-12 text-center">No sprint tasks yet.</p>
            )}
          </div>
        </div>

        {/* Global Portfolio Map + Provider Readiness */}
        <div className="grid grid-cols-1 [&>*]:min-w-0 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2">
            <WorldTrafficMap
              title="Portfolio Geographic Footprint"
              subtitle="Combined organic clicks, impressions & sessions across target countries"
              data={mapData}
            />
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">
                Data sources
              </h2>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Active connections and integrations across the platform
              </p>
            </div>
            <ul className="divide-y divide-[#F3F4F6] text-xs">
              {providerStatus.map((p) => (
                <li key={p.name} className="py-2.5 flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium text-[#111827] flex items-center gap-1.5">
                      {p.configured ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-[#9CA3AF] shrink-0" />
                      )}
                      {p.name}
                    </div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5">{p.detail}</div>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151] shrink-0">
                    {p.tier}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Cross-Client Comparison Table */}
        <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 overflow-x-auto">
          <h2 className="text-sm font-semibold text-[#111827] mb-3">
            Client scorecard
          </h2>
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E6E8EC] text-left text-[#6B7280]">
                <th className="py-2 pr-4">Project</th>
                <th className="py-2 pr-4">Organization</th>
                <th className="py-2 pr-4">Market</th>
                <th className="py-2 pr-4 text-right">Clicks (28d)</th>
                <th className="py-2 pr-4 text-right">Impressions</th>
                <th className="py-2 pr-4 text-right">GA4 Sessions</th>
                <th className="py-2 pr-4 text-right">Tasks (Done/Open)</th>
                <th className="py-2 text-right">Open</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6]">
              {projects.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 pr-4 font-medium text-[#111827]">
                    {p.name}
                    <div className="text-[11px] font-normal text-[#6B7280]">{p.domain}</div>
                  </td>
                  <td className="py-2.5 pr-4 text-[#374151]">{p.orgName}</td>
                  <td className="py-2.5 pr-4 text-[#374151]">{p.country}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{p.clicks28d.toLocaleString()}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{p.impressions28d.toLocaleString()}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{p.ga4Sessions28d.toLocaleString()}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">
                    {p.doneTasks} / {p.openTasks}
                  </td>
                  <td className="py-2.5 text-right">
                    <Link
                      href={`/agency/projects/${p.id}`}
                      className="text-[#4361EE] font-medium hover:underline"
                    >
                      Dashboard →
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
