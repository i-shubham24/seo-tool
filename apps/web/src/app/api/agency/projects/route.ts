import { NextResponse } from 'next/server';
import { asc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';

export async function GET(req: Request) {
  try {
    const ctx = await requireAgencyRole(req);
    const rows = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(projects)
          .where(eq(projects.organizationId, ctx.orgId))
          .orderBy(asc(projects.name))
    );

    return NextResponse.json({
      organization: ctx.organization,
      role: ctx.role,
      projects: rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
