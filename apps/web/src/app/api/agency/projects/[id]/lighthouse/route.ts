import { NextResponse } from 'next/server';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { lighthousePageScans } from '@seo/db/schema';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/** Latest full-site Lighthouse batches (mobile + desktop) for a project. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const rows = await withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
      const [latestMobile] = await tx
        .select({ batchId: lighthousePageScans.batchId })
        .from(lighthousePageScans)
        .where(and(eq(lighthousePageScans.projectId, projectId), eq(lighthousePageScans.formFactor, 'mobile')))
        .orderBy(desc(lighthousePageScans.scannedAt))
        .limit(1);
      const [latestDesktop] = await tx
        .select({ batchId: lighthousePageScans.batchId })
        .from(lighthousePageScans)
        .where(and(eq(lighthousePageScans.projectId, projectId), eq(lighthousePageScans.formFactor, 'desktop')))
        .orderBy(desc(lighthousePageScans.scannedAt))
        .limit(1);

      const batchIds = [latestMobile?.batchId, latestDesktop?.batchId].filter(
        (b): b is string => Boolean(b)
      );
      if (batchIds.length === 0) return [];
      return tx
        .select()
        .from(lighthousePageScans)
        .where(and(eq(lighthousePageScans.projectId, projectId), inArray(lighthousePageScans.batchId, batchIds)))
        .orderBy(desc(lighthousePageScans.scannedAt));
    });
    return NextResponse.json({ pages: rows });
  } catch (err) {
    return handleApiError(err);
  }
}
