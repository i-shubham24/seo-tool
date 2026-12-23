import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { lighthousePageScans } from '@seo/db/schema';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/** Latest full-site Lighthouse batch for a project. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const rows = await withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
      const [latest] = await tx
        .select({ batchId: lighthousePageScans.batchId })
        .from(lighthousePageScans)
        .where(eq(lighthousePageScans.projectId, projectId))
        .orderBy(desc(lighthousePageScans.scannedAt))
        .limit(1);
      if (!latest) return [];
      return tx
        .select()
        .from(lighthousePageScans)
        .where(and(eq(lighthousePageScans.projectId, projectId), eq(lighthousePageScans.batchId, latest.batchId)))
        .orderBy(lighthousePageScans.scannedAt);
    });
    return NextResponse.json({ pages: rows });
  } catch (err) {
    return handleApiError(err);
  }
}
