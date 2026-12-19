import { NextResponse } from 'next/server';
import { asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  projects,
  seoTasks,
  vGscDecliningPages,
  vGscKeywordCannibalization,
} from '@seo/db/schema';
import { toCsv } from '@/lib/csv';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const portalExportTypeSchema = z.enum(['cannibalization', 'declining', 'tasks']);

/**
 * Client-safe read-only CSV export ($0 paid API cost; RLS enforces client_visible=TRUE).
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { ctx } = await getTenantDb(req);
    const url = new URL(req.url);
    const exportType = portalExportTypeSchema.parse(
      url.searchParams.get('type') ?? 'cannibalization'
    );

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

        if (exportType === 'declining') {
          const rows = await tx
            .select()
            .from(vGscDecliningPages)
            .where(eq(vGscDecliningPages.projectId, projectId))
            .orderBy(asc(vGscDecliningPages.clickDelta));
          return {
            filename: `${safeSlug}-declining-pages.csv`,
            csv: toCsv(
              ['page', 'recentClicks', 'prevClicks', 'clickDelta', 'clickChangePct'],
              rows.map((r) => ({
                page: r.page,
                recentClicks: r.recentClicks,
                prevClicks: r.prevClicks,
                clickDelta: r.clickDelta,
                clickChangePct: r.clickChangePct,
              }))
            ),
          };
        }

        if (exportType === 'tasks') {
          const rows = await tx
            .select()
            .from(seoTasks)
            .where(eq(seoTasks.projectId, projectId))
            .orderBy(asc(seoTasks.weekBucket), desc(seoTasks.createdAt));
          return {
            filename: `${safeSlug}-weekly-roadmap.csv`,
            csv: toCsv(
              ['title', 'status', 'weekBucket', 'priority', 'category', 'dueDate'],
              rows.map((r) => ({
                title: r.title,
                status: r.status,
                weekBucket: r.weekBucket,
                priority: r.priority,
                category: r.category,
                dueDate: r.dueDate ?? '',
              }))
            ),
          };
        }

        const rows = await tx
          .select()
          .from(vGscKeywordCannibalization)
          .where(eq(vGscKeywordCannibalization.projectId, projectId))
          .orderBy(desc(vGscKeywordCannibalization.totalImpressions));
        return {
          filename: `${safeSlug}-cannibalization.csv`,
          csv: toCsv(
            ['query', 'competingUrlCount', 'totalImpressions', 'totalClicks'],
            rows.map((r) => ({
              query: r.query,
              competingUrlCount: r.competingUrlCount,
              totalImpressions: r.totalImpressions,
              totalClicks: r.totalClicks,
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
