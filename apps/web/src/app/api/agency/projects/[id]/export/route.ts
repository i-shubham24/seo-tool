import { NextResponse } from 'next/server';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  auditIssues,
  auditRuns,
  projects,
  seoTasks,
  trackedKeywords,
  vGscDecliningPages,
  vGscKeywordCannibalization,
} from '@seo/db/schema';
import { toCsv } from '@/lib/csv';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const exportTypeSchema = z.enum([
  'cannibalization',
  'declining',
  'keywords',
  'tasks',
  'issues',
]);

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const url = new URL(req.url);
    const exportType = exportTypeSchema.parse(url.searchParams.get('type') ?? 'tasks');

    const { filename, csv } = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, normalizedDomain: projects.normalizedDomain })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const safeSlug = project.normalizedDomain.replace(/[^a-z0-9.-]/gi, '-');

        if (exportType === 'cannibalization') {
          const rows = await tx
            .select()
            .from(vGscKeywordCannibalization)
            .where(eq(vGscKeywordCannibalization.projectId, projectId))
            .orderBy(desc(vGscKeywordCannibalization.totalImpressions));
          return {
            filename: `${safeSlug}-cannibalization.csv`,
            csv: toCsv(
              ['query', 'competingUrlCount', 'totalImpressions', 'totalClicks', 'competingPages'],
              rows.map((r) => ({
                query: r.query,
                competingUrlCount: r.competingUrlCount,
                totalImpressions: r.totalImpressions,
                totalClicks: r.totalClicks,
                competingPages: JSON.stringify(r.competingPagesJson),
              }))
            ),
          };
        }

        if (exportType === 'declining') {
          const rows = await tx
            .select()
            .from(vGscDecliningPages)
            .where(eq(vGscDecliningPages.projectId, projectId))
            .orderBy(asc(vGscDecliningPages.clickDelta));
          return {
            filename: `${safeSlug}-declining-pages.csv`,
            csv: toCsv(
              [
                'page',
                'recentClicks',
                'prevClicks',
                'clickDelta',
                'clickChangePct',
                'recentImpressions',
                'prevImpressions',
                'recentAvgPosition',
                'prevAvgPosition',
              ],
              rows.map((r) => ({
                page: r.page,
                recentClicks: r.recentClicks,
                prevClicks: r.prevClicks,
                clickDelta: r.clickDelta,
                clickChangePct: r.clickChangePct,
                recentImpressions: r.recentImpressions,
                prevImpressions: r.prevImpressions,
                recentAvgPosition: r.recentAvgPosition,
                prevAvgPosition: r.prevAvgPosition,
              }))
            ),
          };
        }

        if (exportType === 'keywords') {
          const rows = await tx
            .select()
            .from(trackedKeywords)
            .where(eq(trackedKeywords.projectId, projectId))
            .orderBy(asc(trackedKeywords.keyword));
          return {
            filename: `${safeSlug}-tracked-keywords.csv`,
            csv: toCsv(
              ['keyword', 'country', 'language', 'device', 'trackFrequency', 'maxDepth', 'isPriority'],
              rows.map((r) => ({
                keyword: r.keyword,
                country: r.country,
                language: r.language,
                device: r.device,
                trackFrequency: r.trackFrequency,
                maxDepth: r.maxDepth,
                isPriority: r.isPriority,
              }))
            ),
          };
        }

        if (exportType === 'issues') {
          const [latestRun] = await tx
            .select({ id: auditRuns.id })
            .from(auditRuns)
            .where(eq(auditRuns.projectId, projectId))
            .orderBy(desc(auditRuns.startedAt))
            .limit(1);

          const rows = latestRun
            ? await tx
                .select()
                .from(auditIssues)
                .where(eq(auditIssues.auditRunId, latestRun.id))
                .orderBy(asc(auditIssues.severity), asc(auditIssues.ruleId))
            : [];

          return {
            filename: `${safeSlug}-audit-issues.csv`,
            csv: toCsv(
              ['severity', 'diffStatus', 'category', 'ruleId', 'url', 'title', 'recommendation'],
              rows.map((r) => ({
                severity: r.severity,
                diffStatus: r.diffStatus,
                category: r.category,
                ruleId: r.ruleId,
                url: r.url,
                title: r.title,
                recommendation: r.recommendation ?? '',
              }))
            ),
          };
        }

        const rows = await tx
          .select()
          .from(seoTasks)
          .where(eq(seoTasks.projectId, projectId))
          .orderBy(asc(seoTasks.weekBucket), desc(seoTasks.createdAt));

        return {
          filename: `${safeSlug}-sprint-tasks.csv`,
          csv: toCsv(
            [
              'title',
              'status',
              'weekBucket',
              'priority',
              'category',
              'effort',
              'targetUrl',
              'targetKeyword',
              'assigneeName',
              'clientVisible',
              'dueDate',
            ],
            rows.map((r) => ({
              title: r.title,
              status: r.status,
              weekBucket: r.weekBucket,
              priority: r.priority,
              category: r.category,
              effort: r.effort,
              targetUrl: r.targetUrl ?? '',
              targetKeyword: r.targetKeyword ?? '',
              assigneeName: r.assigneeName ?? '',
              clientVisible: r.clientVisible,
              dueDate: r.dueDate ?? '',
            }))
          ),
        };
      }
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
