import { NextResponse } from 'next/server';
import { and, desc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import {
  clientReports,
  ga4DailyMetrics,
  gscDailyMetrics,
  gscSiteDaily,
  projects,
  seoTasks,
} from '@seo/db/schema';
import { AuthError, handleApiError, requireSession } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { latestGa4Date, latestGscDate, shiftIso } from '@/lib/google-windows';

/**
 * Strictly read-only ($0 paid API cost) live weekly status feed for Team Lead / Client Portal:
 * - 7d vs previous 7d live synced GSC/GA4 KPIs
 * - Tasks completed this week & planned for next week (RLS restricts clients to client_visible=true)
 * - Latest published weekly & monthly reports
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireSession(req);

    const data = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            name: projects.name,
            domain: projects.domain,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        // "Last 7 days" ends on the latest Search Console day, like Search Console;
        // GA4 weeks end yesterday in the property time zone.
        const latestGsc = await latestGscDate(tx, projectId);
        const d7 = shiftIso(latestGsc, -6);
        const d14 = shiftIso(latestGsc, -13);
        const latestGa4 = await latestGa4Date(tx, projectId);
        const g7 = shiftIso(latestGa4, -6);

        const [currGscQuery] = await tx
          .select({
            clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}) / NULLIF(SUM(${gscDailyMetrics.impressions}), 0))::numeric, 2), 0)::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, d7)
            )
          );

        const [currGscSite] = await tx
          .select({
            rows: sql<number>`COUNT(*)::int`,
            clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscSiteDaily.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscSiteDaily.avgPosition} * ${gscSiteDaily.impressions}) / NULLIF(SUM(${gscSiteDaily.impressions}), 0))::numeric, 2), 0)::float`,
          })
          .from(gscSiteDaily)
          .where(
            and(
              eq(gscSiteDaily.projectId, projectId),
              eq(gscSiteDaily.country, '*'),
              gte(gscSiteDaily.metricDate, d7)
            )
          );
        // Property totals include anonymised queries; fall back to the query-level sum.
        const currGsc = currGscSite && currGscSite.rows > 0 ? currGscSite : currGscQuery;

        const [prevGscQuery] = await tx
          .select({
            clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}) / NULLIF(SUM(${gscDailyMetrics.impressions}), 0))::numeric, 2), 0)::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, d14),
              lt(gscDailyMetrics.metricDate, d7)
            )
          );

        const [prevGscSite] = await tx
          .select({
            rows: sql<number>`COUNT(*)::int`,
            clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscSiteDaily.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND((SUM(${gscSiteDaily.avgPosition} * ${gscSiteDaily.impressions}) / NULLIF(SUM(${gscSiteDaily.impressions}), 0))::numeric, 2), 0)::float`,
          })
          .from(gscSiteDaily)
          .where(
            and(
              eq(gscSiteDaily.projectId, projectId),
              eq(gscSiteDaily.country, '*'),
              gte(gscSiteDaily.metricDate, d14),
              lt(gscSiteDaily.metricDate, d7)
            )
          );
        // Property totals include anonymised queries; fall back to the query-level sum.
        const prevGsc = prevGscSite && prevGscSite.rows > 0 ? prevGscSite : prevGscQuery;

        const [currGa4] = await tx
          .select({
            sessions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.organicSessions}), 0)::int`,
            conversions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.conversions}), 0)::int`,
          })
          .from(ga4DailyMetrics)
          .where(
            and(
              eq(ga4DailyMetrics.projectId, projectId),
              gte(ga4DailyMetrics.metricDate, g7),
              lte(ga4DailyMetrics.metricDate, latestGa4)
            )
          );

        const visibleTasks = await tx
          .select({
            id: seoTasks.id,
            title: seoTasks.title,
            category: seoTasks.category,
            priority: seoTasks.priority,
            status: seoTasks.status,
            weekBucket: seoTasks.weekBucket,
            targetUrl: seoTasks.targetUrl,
            targetKeyword: seoTasks.targetKeyword,
            assigneeName: seoTasks.assigneeName,
            dueDate: seoTasks.dueDate,
            approvalStatus: seoTasks.approvalStatus,
            publishPayloadJson: seoTasks.publishPayloadJson,
            completedAt: seoTasks.completedAt,
          })
          .from(seoTasks)
          .where(eq(seoTasks.projectId, projectId))
          .orderBy(desc(seoTasks.updatedAt));

        const doneThisWeek = visibleTasks.filter((t) => t.status === 'done');
        const inProgressThisWeek = visibleTasks.filter(
          (t) =>
            (t.status === 'in_progress' || t.status === 'todo') &&
            t.weekBucket === 'this_week'
        );
        const plannedNextWeek = visibleTasks.filter(
          (t) =>
            t.status !== 'done' &&
            t.status !== 'deferred' &&
            t.weekBucket === 'next_week'
        );

        const reports = await tx
          .select({
            id: clientReports.id,
            reportType: clientReports.reportType,
            title: clientReports.title,
            periodStart: clientReports.periodStart,
            periodEnd: clientReports.periodEnd,
            publishedAt: clientReports.publishedAt,
            hasPdf: sql<boolean>`${clientReports.pdfStoragePath} IS NOT NULL`,
          })
          .from(clientReports)
          .where(
            and(
              eq(clientReports.projectId, projectId),
              eq(clientReports.publishedToClient, true)
            )
          )
          .orderBy(desc(clientReports.periodEnd))
          .limit(8);

        return {
          project,
          canApproveAndComment: ctx.role !== 'client_viewer',
          pulse7d: {
            clicks: currGsc?.clicks ?? 0,
            prevClicks: prevGsc?.clicks ?? 0,
            impressions: currGsc?.impressions ?? 0,
            prevImpressions: prevGsc?.impressions ?? 0,
            avgPosition: currGsc?.avgPosition ?? 0,
            prevAvgPosition: prevGsc?.avgPosition ?? 0,
            ga4Sessions: currGa4?.sessions ?? 0,
            ga4Conversions: currGa4?.conversions ?? 0,
          },
          doneThisWeek,
          inProgressThisWeek,
          plannedNextWeek,
          publishedReports: reports,
        };
      }
    );

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
