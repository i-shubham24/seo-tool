import { NextResponse } from 'next/server';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  gscDailyMetrics,
  internalLinkSuggestions,
  projects,
} from '@seo/db/schema';
import { buildInternalLinkSuggestions } from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const patchLinkSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['pending', 'applied', 'dismissed']),
});

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const suggestions = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(internalLinkSuggestions)
          .where(eq(internalLinkSuggestions.projectId, projectId))
          .orderBy(desc(internalLinkSuggestions.createdAt))
          .limit(30)
    );

    return NextResponse.json({ suggestions });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * Generates concrete $0 internal link anchor & placement suggestions from synced GSC data.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const start30 = isoDaysAgo(30);

    const created = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const pageAgg = await tx
          .select({
            page: gscDailyMetrics.page,
            clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
            impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
            avgPosition: sql<number>`COALESCE(ROUND(AVG(${gscDailyMetrics.avgPosition})::numeric, 1), 0)::float`,
            topQuery: sql<string>`(ARRAY_AGG(${gscDailyMetrics.query} ORDER BY ${gscDailyMetrics.impressions} DESC))[1]`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, start30)
            )
          )
          .groupBy(gscDailyMetrics.page)
          .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`))
          .limit(40);

        const candidates = buildInternalLinkSuggestions(
          pageAgg.map((r) => ({
            page: r.page,
            clicks: r.clicks,
            impressions: r.impressions,
            avgPosition: r.avgPosition,
            topQuery: r.topQuery ?? 'related products',
          })),
          12
        );

        if (candidates.length === 0) return [];

        // Clear older pending suggestions to avoid duplicate spam
        await tx
          .delete(internalLinkSuggestions)
          .where(
            and(
              eq(internalLinkSuggestions.projectId, projectId),
              eq(internalLinkSuggestions.status, 'pending')
            )
          );

        return tx
          .insert(internalLinkSuggestions)
          .values(
            candidates.map((c) => ({
              organizationId: project.organizationId,
              projectId,
              sourceUrl: c.sourceUrl,
              targetUrl: c.targetUrl,
              anchorText: c.anchorText,
              targetKeyword: c.targetKeyword,
              reason: c.reason,
              status: 'pending',
              createdByUserId: ctx.user.id,
            }))
          )
          .returning();
      }
    );

    return NextResponse.json({ suggestions: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = patchLinkSchema.parse(await req.json());

    const updated = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .update(internalLinkSuggestions)
          .set({ status: body.status, updatedAt: new Date() })
          .where(
            and(
              eq(internalLinkSuggestions.id, body.id),
              eq(internalLinkSuggestions.projectId, projectId)
            )
          )
          .returning();
        return row ?? null;
      }
    );

    if (!updated) throw new AuthError(404, 'Suggestion not found');
    return NextResponse.json({ suggestion: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
