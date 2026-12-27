import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureProjectSecurityChecklistSeeded, withTenantContext } from '@seo/db';
import { securityChecklistItems } from '@seo/db/schema';
import { AuthError, handleApiError, requireSuperAdmin } from '@/lib/rbac';
import {
  assertSuperAdminProject,
  computeChecklistStats,
} from '@/lib/security-server';

export const dynamic = 'force-dynamic';

const PatchChecklistSchema = z.object({
  checklistScope: z.enum(['production_103', 'architecture_resilience']),
  itemKey: z.string().min(1).max(60),
  status: z.enum(['pass', 'fail', 'warn', 'pending', 'not_applicable']),
  notes: z.string().max(2000).optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const url = new URL(req.url);
    const scopeFilter = url.searchParams.get('scope');
    const statusFilter = url.searchParams.get('status');

    const items = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        await ensureProjectSecurityChecklistSeeded(tx, ctx.orgId, project.id);
        return tx
          .select()
          .from(securityChecklistItems)
          .where(eq(securityChecklistItems.projectId, project.id));
      }
    );

    items.sort((a, b) => (a.itemNumber ?? 999) - (b.itemNumber ?? 999));

    const filtered = items.filter((item) => {
      if (scopeFilter && item.checklistScope !== scopeFilter) return false;
      if (statusFilter && item.status !== statusFilter) return false;
      return true;
    });

    return NextResponse.json({
      items: filtered,
      stats: computeChecklistStats(items),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const body = PatchChecklistSchema.parse(await req.json());

    const [updated] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        await ensureProjectSecurityChecklistSeeded(tx, ctx.orgId, project.id);
        return tx
          .update(securityChecklistItems)
          .set({
            status: body.status,
            ...(body.notes !== undefined ? { notes: body.notes } : {}),
            autoSource: 'manual',
            updatedByUserId: ctx.user.id,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(securityChecklistItems.projectId, project.id),
              eq(securityChecklistItems.checklistScope, body.checklistScope),
              eq(securityChecklistItems.itemKey, body.itemKey)
            )
          )
          .returning();
      }
    );

    if (!updated) {
      throw new AuthError(404, 'Checklist item not found');
    }

    return NextResponse.json({ item: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
