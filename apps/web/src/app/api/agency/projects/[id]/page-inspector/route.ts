import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { pageInspections } from '@seo/db/schema';
import { isPageInspectionRunning } from '@/lib/queues';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/** Latest Page Inspector batch for a project, worst pages first, plus whether a run is in progress. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const pages = await withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
      const [latest] = await tx
        .select({ batchId: pageInspections.batchId })
        .from(pageInspections)
        .where(eq(pageInspections.projectId, projectId))
        .orderBy(desc(pageInspections.inspectedAt))
        .limit(1);
      if (!latest) return [];
      return tx
        .select()
        .from(pageInspections)
        .where(and(eq(pageInspections.projectId, projectId), eq(pageInspections.batchId, latest.batchId)))
        .orderBy(pageInspections.inspectedAt);
    });
    const running = await isPageInspectionRunning(projectId).catch(() => false);
    return NextResponse.json({ pages, running });
  } catch (err) {
    return handleApiError(err);
  }
}
