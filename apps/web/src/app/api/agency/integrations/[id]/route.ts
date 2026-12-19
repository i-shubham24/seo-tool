import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { agencyIntegrations } from '@seo/db/schema';
import { AuthError, handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const integrationId = uuidParamSchema.parse(id);
    const ctx = await requireSuperAdmin(req);

    const deleted = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .delete(agencyIntegrations)
          .where(eq(agencyIntegrations.id, integrationId))
          .returning({ id: agencyIntegrations.id });
        return row ?? null;
      }
    );

    if (!deleted) {
      throw new AuthError(404, 'Shared agency integration not found');
    }

    return NextResponse.json({ deleted: true, id: deleted.id });
  } catch (err) {
    return handleApiError(err);
  }
}
