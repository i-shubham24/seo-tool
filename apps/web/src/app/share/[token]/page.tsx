import { createHash } from 'node:crypto';
import { resolveBrandColor } from '@/lib/brand-color';
import { notFound } from 'next/navigation';
import { and, asc, desc, eq, gte, isNull, lte, or, sql, gt } from 'drizzle-orm';
import { getAdminDb } from '@seo/db';
import {
  clientReports,
  ga4DailyMetrics,
  gscDailyMetrics,
  gscSiteDaily,
  organization,
  projectAnnotations,
  projects,
  reportShareLinks,
  seoTasks,
} from '@seo/db/schema';

export const dynamic = 'force-dynamic';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Public read-only white-label client snapshot page.
 * Validates SHA-256 token hash, enforces expiry & revocation, executes $0 paid APIs,
 * and exposes ONLY pre-synced metrics, published summaries, and client_visible items.
 */
export default async function SharedSnapshotPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!token || token.length < 16 || token.length > 128) {
    notFound();
  }

  const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
  const db = getAdminDb();

  const [share] = await db
    .select()
    .from(reportShareLinks)
    .where(
      and(
        eq(reportShareLinks.tokenHash, tokenHash),
        isNull(reportShareLinks.revokedAt),
        or(
          isNull(reportShareLinks.expiresAt),
          gt(reportShareLinks.expiresAt, new Date())
        )
      )
    )
    .limit(1);

  if (!share) {
    notFound();
  }

  await db
    .update(reportShareLinks)
    .set({
      viewCount: sql`${reportShareLinks.viewCount} + 1`,
      lastViewedAt: new Date(),
    })
    .where(eq(reportShareLinks.id, share.id));

  const [org] = await db
    .select({
      name: organization.name,
      whiteLabelLogoUrl: organization.whiteLabelLogoUrl,
      primaryColor: organization.primaryColor,
    })
    .from(organization)
    .where(eq(organization.id, share.organizationId))
    .limit(1);

  const [project] = await db
    .select({
      id: projects.id,
      name: projects.name,
      domain: projects.domain,
      normalizedDomain: projects.normalizedDomain,
      targetCountry: projects.targetCountry,
    })
    .from(projects)
    .where(eq(projects.id, share.projectId))
    .limit(1);

  if (!org || !project) {
    notFound();
  }

  const recentStart = isoDaysAgo(30);
  const recentEnd = isoDaysAgo(3);

  const [gscAggQuery] = await db
    .select({
      clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
      weightedPos: sql<number>`COALESCE(SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}), 0)::float8`,
    })
    .from(gscDailyMetrics)
    .where(
      and(
        eq(gscDailyMetrics.projectId, project.id),
        gte(gscDailyMetrics.metricDate, recentStart),
        lte(gscDailyMetrics.metricDate, recentEnd)
      )
    );

  const [gscAggSite] = await db
    .select({
      rows: sql<number>`COUNT(*)::int`,
      clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
      impressions: sql<number>`COALESCE(SUM(${gscSiteDaily.impressions}), 0)::int`,
      weightedPos: sql<number>`COALESCE(SUM(${gscSiteDaily.avgPosition} * ${gscSiteDaily.impressions}), 0)::float8`,
    })
    .from(gscSiteDaily)
    .where(
      and(
        eq(gscSiteDaily.projectId, project.id),
        eq(gscSiteDaily.country, '*'),
        gte(gscSiteDaily.metricDate, recentStart),
        lte(gscSiteDaily.metricDate, recentEnd)
      )
    );
  // Property totals include anonymised queries; fall back to the query-level sum.
  const gscAgg = gscAggSite && gscAggSite.rows > 0 ? gscAggSite : gscAggQuery;

  const [ga4Agg] = await db
    .select({
      sessions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.organicSessions}), 0)::int`,
      conversions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.conversions}), 0)::int`,
    })
    .from(ga4DailyMetrics)
    .where(
      and(
        eq(ga4DailyMetrics.projectId, project.id),
        gte(ga4DailyMetrics.metricDate, recentStart),
        lte(ga4DailyMetrics.metricDate, recentEnd)
      )
    );

  const [publishedReport] = share.reportId
    ? await db
        .select({
          title: clientReports.title,
          periodStart: clientReports.periodStart,
          periodEnd: clientReports.periodEnd,
          aiExecutiveSummary: clientReports.aiExecutiveSummary,
          reportType: clientReports.reportType,
        })
        .from(clientReports)
        .where(
          and(
            eq(clientReports.id, share.reportId),
            eq(clientReports.publishedToClient, true)
          )
        )
        .limit(1)
    : await db
        .select({
          title: clientReports.title,
          periodStart: clientReports.periodStart,
          periodEnd: clientReports.periodEnd,
          aiExecutiveSummary: clientReports.aiExecutiveSummary,
          reportType: clientReports.reportType,
        })
        .from(clientReports)
        .where(
          and(
            eq(clientReports.projectId, project.id),
            eq(clientReports.publishedToClient, true)
          )
        )
        .orderBy(desc(clientReports.periodEnd))
        .limit(1);

  const tasks = await db
    .select({
      id: seoTasks.id,
      title: seoTasks.title,
      category: seoTasks.category,
      priority: seoTasks.priority,
      status: seoTasks.status,
      weekBucket: seoTasks.weekBucket,
      targetUrl: seoTasks.targetUrl,
    })
    .from(seoTasks)
    .where(
      and(eq(seoTasks.projectId, project.id), eq(seoTasks.clientVisible, true))
    )
    .orderBy(asc(seoTasks.weekBucket), desc(seoTasks.createdAt));

  const annotations = await db
    .select({
      id: projectAnnotations.id,
      annotationDate: projectAnnotations.annotationDate,
      title: projectAnnotations.title,
      category: projectAnnotations.category,
    })
    .from(projectAnnotations)
    .where(
      and(
        eq(projectAnnotations.projectId, project.id),
        eq(projectAnnotations.clientVisible, true)
      )
    )
    .orderBy(desc(projectAnnotations.annotationDate))
    .limit(12);

  const clicks = gscAgg?.clicks ?? 0;
  const impressions = gscAgg?.impressions ?? 0;
  const ctr = impressions > 0 ? ((clicks / impressions) * 100).toFixed(2) : '0.00';
  const avgPos =
    impressions > 0 ? ((gscAgg?.weightedPos ?? 0) / impressions).toFixed(1) : '—';

  const doneThisWeek = tasks.filter((t) => t.status === 'done').slice(0, 12);
  const nextWeek = tasks
    .filter((t) => t.status !== 'done' && t.weekBucket === 'next_week')
    .slice(0, 12);

  const accent = (() => {
    const brand = resolveBrandColor(org.primaryColor);
    const c = brand.toLowerCase();
    const m = /^#?([0-9a-f]{6})$/.exec(c);
    if (!m) return '#4361EE';
    const hex = m[1]!;
    const lum =
      0.2126 * (parseInt(hex.slice(0, 2), 16) / 255) +
      0.7152 * (parseInt(hex.slice(2, 4), 16) / 255) +
      0.0722 * (parseInt(hex.slice(4, 6), 16) / 255);
    return lum < 0.2 ? '#4361EE' : brand;
  })();

  return (
    <div className="min-h-screen bg-[#F6F7F9] text-[#111827] py-10 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="bg-white border border-[#E6E8EC] rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {org.whiteLabelLogoUrl ? (
              <img
                src={org.whiteLabelLogoUrl}
                alt={org.name}
                className="w-10 h-10 rounded-full object-cover border border-[#E6E8EC]"
              />
            ) : (
              <div
                className="w-10 h-10 rounded-full flex items-center justify-center text-white font-semibold"
                style={{ backgroundColor: accent }}
              >
                {org.name.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div>
              <div className="text-xs font-medium text-[#6B7280]">{org.name}</div>
              <h1 className="text-lg font-semibold tracking-tight">
                {project.name} — SEO Progress Snapshot
              </h1>
              <div className="text-xs text-[#6B7280]">
                {project.normalizedDomain} · {project.targetCountry} · Last 28 days ({recentStart} → {recentEnd})
              </div>
            </div>
          </div>
          <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#059669]">
            Read-Only Snapshot
          </span>
        </header>

        <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { label: 'Organic Clicks', value: clicks.toLocaleString() },
            { label: 'Impressions', value: impressions.toLocaleString() },
            { label: 'Avg CTR', value: `${ctr}%` },
            { label: 'Avg Position', value: avgPos },
            { label: 'Organic Sessions', value: (ga4Agg?.sessions ?? 0).toLocaleString() },
          ].map((item) => (
            <div
              key={item.label}
              className="bg-white border border-[#E6E8EC] rounded-2xl p-4"
            >
              <div className="text-[11px] text-[#6B7280]">{item.label}</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{item.value}</div>
            </div>
          ))}
        </section>

        {publishedReport && (
          <section className="bg-white border border-[#E6E8EC] rounded-2xl p-6 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">{publishedReport.title}</h2>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#374151] capitalize">
                {publishedReport.reportType}
              </span>
            </div>
            <div className="text-xs text-[#6B7280]">
              {publishedReport.periodStart} → {publishedReport.periodEnd}
            </div>
            <p className="text-sm text-[#374151] whitespace-pre-line leading-relaxed pt-1">
              {publishedReport.aiExecutiveSummary}
            </p>
          </section>
        )}

        <section className="grid grid-cols-1 [&>*]:min-w-0 md:grid-cols-2 gap-4">
          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold">
              Completed Work ({doneThisWeek.length})
            </h2>
            {doneThisWeek.length === 0 ? (
              <p className="text-xs text-[#6B7280]">
                No completed tasks published yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {doneThisWeek.map((t) => (
                  <li
                    key={t.id}
                    className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs"
                  >
                    <div className="font-medium text-[#111827]">{t.title}</div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5 capitalize">
                      {t.category.replace(/_/g, ' ')} · {t.priority}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold">
              Planned next week ({nextWeek.length})
            </h2>
            {nextWeek.length === 0 ? (
              <p className="text-xs text-[#6B7280]">
                Upcoming sprint items will appear here once scheduled.
              </p>
            ) : (
              <ul className="space-y-2">
                {nextWeek.map((t) => (
                  <li
                    key={t.id}
                    className="p-3 rounded-xl bg-[#FAFAFB] border border-[#E6E8EC] text-xs"
                  >
                    <div className="font-medium text-[#111827]">{t.title}</div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5 capitalize">
                      {t.category.replace(/_/g, ' ')} · {t.priority}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {annotations.length > 0 && (
          <section className="bg-white border border-[#E6E8EC] rounded-2xl p-5 space-y-2">
            <h2 className="text-sm font-semibold">SEO Change Log & Timeline</h2>
            <div className="divide-y divide-[#F3F4F6]">
              {annotations.map((a) => (
                <div
                  key={a.id}
                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <span className="font-medium text-[#111827]">{a.title}</span>
                  <span className="text-[#6B7280] tabular-nums">
                    {String(a.annotationDate)} · {a.category.replace(/_/g, ' ')}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        <footer className="text-center text-[11px] text-[#6B7280] pt-2">
          Built by AssignXperts · Shared snapshot: {share.label}
          {share.expiresAt
            ? ` · Expires ${new Date(share.expiresAt).toLocaleDateString()}`
            : ''}
        </footer>
      </div>
    </div>
  );
}
