import { redirect } from 'next/navigation';
import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import { getAdminDb } from '@seo/db';
import {
  globalDomainCache,
  gscSiteDaily,
  agencyIntegrations,
  auditRuns,
  apiUsageLedger,
  ga4DailyMetrics,
  gscDailyMetrics,
  organization,
  projects,
  seoTasks,
} from '@seo/db/schema';
import {
  ExecutiveRollupClient,
  type ExecutiveProjectRow,
  type ProviderStatusItem,
} from '@/components/agency/ExecutiveRollupClient';
import { isAgencyRole } from '@/lib/auth-permissions';
import { requireSession } from '@/lib/rbac';
import { getCrawlQueue } from '@/lib/queues';

export const dynamic = 'force-dynamic';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export default async function ExecutiveRollupPage() {
  let ctx;
  try {
    ctx = await requireSession();
  } catch {
    redirect('/login');
  }

  if (!isAgencyRole(ctx.role)) {
    redirect('/portal');
  }

  const db = getAdminDb();
  const start28 = isoDaysAgo(30);
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const orgRows = await db
    .select({ id: organization.id, name: organization.name, slug: organization.slug })
    .from(organization)
    .where(eq(organization.isArchived, false))
    .orderBy(asc(organization.name));

  const projectRows = await db
    .select({
      id: projects.id,
      organizationId: projects.organizationId,
      name: projects.name,
      normalizedDomain: projects.normalizedDomain,
      targetCountry: projects.targetCountry,
      gscPropertyUri: projects.gscPropertyUri,
      ga4PropertyId: projects.ga4PropertyId,
      bingSiteUrl: projects.bingSiteUrl,
    })
    .from(projects)
    .where(eq(projects.isActive, true))
    .orderBy(asc(projects.name));

  const orgNameMap = new Map(orgRows.map((o) => [o.id, o.name]));
  const visibleProjects =
    ctx.role === 'agency_super_admin'
      ? projectRows.filter((p) => orgNameMap.has(p.organizationId))
      : projectRows.filter((p) => p.organizationId === ctx.orgId);

  const gscQueryTotals = await db
    .select({
      projectId: gscDailyMetrics.projectId,
      clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
    })
    .from(gscDailyMetrics)
    .where(gte(gscDailyMetrics.metricDate, start28))
    .groupBy(gscDailyMetrics.projectId);
  // Property totals include anonymised queries; prefer them where synced.
  const gscSiteTotals = await db
    .select({
      projectId: gscSiteDaily.projectId,
      clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
      impressions: sql<number>`COALESCE(SUM(${gscSiteDaily.impressions}), 0)::int`,
    })
    .from(gscSiteDaily)
    .where(and(eq(gscSiteDaily.country, '*'), gte(gscSiteDaily.metricDate, start28)))
    .groupBy(gscSiteDaily.projectId);
  const siteTotalIds = new Set(gscSiteTotals.map((r) => r.projectId));
  const gscTotals = [...gscSiteTotals, ...gscQueryTotals.filter((r) => !siteTotalIds.has(r.projectId))];

  const [oprLatest] = await db
    .select({ last: sql<Date | null>`MAX(${globalDomainCache.fetchedAt})` })
    .from(globalDomainCache)
    .where(eq(globalDomainCache.provider, 'openpagerank'));
  const oprLastAt = oprLatest?.last ? new Date(oprLatest.last) : null;
  // The nightly sync refreshes authority every run, so >2 days without a write means calls are failing.
  const oprStale = !oprLastAt || Date.now() - oprLastAt.getTime() > 2 * 86_400_000;

  const ga4Totals = await db
    .select({
      projectId: ga4DailyMetrics.projectId,
      sessions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.organicSessions}), 0)::int`,
    })
    .from(ga4DailyMetrics)
    .where(gte(ga4DailyMetrics.metricDate, start28))
    .groupBy(ga4DailyMetrics.projectId);

  const taskTotals = await db
    .select({
      projectId: seoTasks.projectId,
      doneCount: sql<number>`COUNT(*) FILTER (WHERE ${seoTasks.status} = 'done')::int`,
      openCount: sql<number>`COUNT(*) FILTER (WHERE ${seoTasks.status} IN ('todo', 'in_progress'))::int`,
    })
    .from(seoTasks)
    .groupBy(seoTasks.projectId);

  const [spendRow] = await db
    .select({
      totalMicroUsd: sql<number>`COALESCE(SUM(${apiUsageLedger.estimatedCostMicroUsd}), 0)::bigint`,
    })
    .from(apiUsageLedger)
    .where(
      ctx.role === 'agency_super_admin'
        ? gte(apiUsageLedger.createdAt, monthStart)
        : and(
            gte(apiUsageLedger.createdAt, monthStart),
            eq(apiUsageLedger.organizationId, ctx.orgId)
          )
    );

  const sharedInts = await db
    .select({ provider: agencyIntegrations.provider, status: agencyIntegrations.status })
    .from(agencyIntegrations);

  const gscMap = new Map(gscTotals.map((g) => [g.projectId, g]));
  const ga4Map = new Map(ga4Totals.map((g) => [g.projectId, g]));
  const taskMap = new Map(taskTotals.map((t) => [t.projectId, t]));

  const summaryRows: ExecutiveProjectRow[] = visibleProjects.map((p) => {
    const gsc = gscMap.get(p.id);
    const ga4 = ga4Map.get(p.id);
    const tk = taskMap.get(p.id);
    return {
      id: p.id,
      name: p.name,
      orgName: orgNameMap.get(p.organizationId) ?? 'Organization',
      domain: p.normalizedDomain,
      country: p.targetCountry,
      clicks28d: gsc?.clicks ?? 0,
      impressions28d: gsc?.impressions ?? 0,
      ga4Sessions28d: ga4?.sessions ?? 0,
      doneTasks: tk?.doneCount ?? 0,
      openTasks: tk?.openCount ?? 0,
      gscConnected: Boolean(p.gscPropertyUri),
      ga4Connected: Boolean(p.ga4PropertyId),
      bingConnected: Boolean(p.bingSiteUrl),
    };
  });

  // Live engine checks: a worker heartbeat (BullMQ) and the most recent real audit.
  let workerCount = 0;
  try {
    workerCount = await Promise.race([
      getCrawlQueue().getWorkersCount(),
      new Promise<number>((resolve) => setTimeout(() => resolve(0), 1500)),
    ]);
  } catch {
    workerCount = 0;
  }
  const [lastAudit] = await getAdminDb()
    .select({
      status: auditRuns.status,
      completedAt: auditRuns.completedAt,
      errorMessage: auditRuns.errorMessage,
    })
    .from(auditRuns)
    .where(eq(auditRuns.organizationId, ctx.orgId))
    .orderBy(desc(auditRuns.createdAt))
    .limit(1);

  const hasGoogle = sharedInts.some((i) => i.provider === 'google' && i.status === 'connected');
  const hasBing = sharedInts.some((i) => i.provider === 'bing' && i.status === 'connected');

  const providerStatus: ProviderStatusItem[] = [
    {
      name: 'Google Search Console & GA4',
      tier: 'Free',
      configured: hasGoogle,
      detail: hasGoogle
        ? 'Connected via Shared OAuth (also powers URL Inspection & Geo/Channel charts)'
        : 'Connect in Shared Integrations',
    },
    {
      name: 'Bing Webmaster Tools',
      tier: 'Free',
      configured: hasBing,
      detail: hasBing ? 'Shared API key active' : 'Optional free backlink & Bing stats',
    },
    {
      name: 'OpenPageRank',
      tier: 'Free',
      configured: Boolean(process.env.OPENPAGERANK_API_KEY?.trim()) && !oprStale,
      detail: !process.env.OPENPAGERANK_API_KEY?.trim()
        ? 'Add OPENPAGERANK_API_KEY in .env'
        : oprStale
          ? `Key set, but no successful lookup since ${oprLastAt ? oprLastAt.toISOString().slice(0, 10) : 'setup'}. Whitelist this server's IP in your OpenPageRank account.`
          : `Domain authority refreshed ${oprLastAt!.toISOString().slice(0, 10)}`,
    },
    {
      name: 'PageSpeed & CrUX Field CWV',
      tier: 'Free',
      configured: Boolean(process.env.PAGESPEED_API_KEY?.trim()),
      detail: process.env.PAGESPEED_API_KEY?.trim()
        ? 'Lab + CrUX key configured'
        : 'Add PAGESPEED_API_KEY in .env',
    },
    {
      name: 'Gemini / Claude AI Router',
      tier: 'AI',
      configured: Boolean(
        process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
          process.env.ANTHROPIC_API_KEY?.trim()
      ),
      detail: `Fast: ${process.env.AI_MODEL_FAST || 'default'}`,
    },
    {
      name: 'DataForSEO',
      tier: 'Pay-As-You-Go',
      configured: Boolean(
        process.env.DATAFORSEO_LOGIN?.trim() && process.env.DATAFORSEO_PASSWORD?.trim()
      ),
      detail: `Mode: ${process.env.DATAFORSEO_ENV || 'sandbox'}`,
    },
    {
      name: 'Serper.dev',
      tier: 'Pay-As-You-Go',
      configured: Boolean(process.env.SERPER_API_KEY?.trim()),
      detail: process.env.SERPER_API_KEY?.trim()
        ? 'Live SERP fallback configured'
        : 'Optional paid fallback',
    },
    {
      name: 'Background workers',
      tier: 'Free',
      configured: workerCount > 0,
      detail:
        workerCount > 0
          ? `${workerCount} worker${workerCount === 1 ? '' : 's'} online (audits, syncs, digests run on schedule)`
          : 'Not running: audits stay queued and nightly syncs never run. Start with pnpm --filter @seo/workers dev',
    },
    {
      name: 'SquirrelScan site crawler',
      tier: 'Free',
      configured: lastAudit?.status === 'completed',
      detail: lastAudit
        ? lastAudit.status === 'completed'
          ? `Last real audit ${lastAudit.completedAt ? new Date(lastAudit.completedAt).toLocaleDateString() : ''}`
          : `Last audit ${lastAudit.status}${lastAudit.errorMessage ? `: ${lastAudit.errorMessage.slice(0, 90)}` : ''}`
        : 'No audit has run yet',
    },
    {
      name: 'Digest email (Resend)',
      tier: 'Free',
      configured: Boolean(process.env.RESEND_API_KEY?.trim() && process.env.DIGEST_EMAIL_FROM?.trim()),
      detail:
        process.env.RESEND_API_KEY?.trim() && process.env.DIGEST_EMAIL_FROM?.trim()
          ? 'Monday digests are emailed with the PDF attached'
          : 'Add RESEND_API_KEY and DIGEST_EMAIL_FROM to email digests (webhook delivery works without it)',
    },
    {
      name: 'Google Business Profile (Maps)',
      tier: 'Free',
      configured: false,
      detail: 'APIs enabled — waiting on Google approval form + business.manage scope',
    },
    {
      name: 'Google Ads API',
      tier: 'Free',
      configured: Boolean(process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim()),
      detail: process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim()
        ? `Access: ${process.env.GOOGLE_ADS_ACCESS_LEVEL || 'test'} · MCC ${process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || 'unset'} (upgrade to Basic Access for live client accounts)`
        : 'Needs MCC Manager Account API Center token (GA4 already tracks Paid Search)',
    },
  ];

  return (
    <ExecutiveRollupClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={{
        id: ctx.organization.id,
        name: ctx.organization.name,
        whiteLabelLogoUrl: ctx.organization.whiteLabelLogoUrl,
      }}
      organizations={orgRows}
      projects={summaryRows}
      totalSpendUsd={Number(spendRow?.totalMicroUsd ?? 0) / 1_000_000}
      providerStatus={providerStatus}
    />
  );
}
