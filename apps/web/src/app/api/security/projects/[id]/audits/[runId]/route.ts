import { and, desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { securityAuditIssues, securityAuditRuns } from '@seo/db/schema';
import { AuthError, handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { assertSuperAdminProject } from '@/lib/security-server';

export const dynamic = 'force-dynamic';

const UpdateIssueSchema = z.object({
  issueId: z.string().uuid(),
  status: z.enum(['open', 'accepted_risk', 'false_positive', 'fixed']),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; runId: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id, runId } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);

    const result = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [run] = await tx
          .select()
          .from(securityAuditRuns)
          .where(
            and(
              eq(securityAuditRuns.id, runId),
              eq(securityAuditRuns.projectId, project.id)
            )
          )
          .limit(1);

        if (!run) {
          throw new AuthError(404, 'Security audit run not found');
        }

        const issues = await tx
          .select()
          .from(securityAuditIssues)
          .where(eq(securityAuditIssues.runId, run.id))
          .orderBy(desc(securityAuditIssues.createdAt));

        return { run, issues };
      }
    );

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; runId: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id, runId } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const body = UpdateIssueSchema.parse(await req.json());

    const [updated] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        tx
          .update(securityAuditIssues)
          .set({ status: body.status, updatedAt: new Date() })
          .where(
            and(
              eq(securityAuditIssues.id, body.issueId),
              eq(securityAuditIssues.runId, runId),
              eq(securityAuditIssues.projectId, project.id)
            )
          )
          .returning({ id: securityAuditIssues.id, status: securityAuditIssues.status })
    );

    if (!updated) {
      throw new AuthError(404, 'Security issue not found');
    }

    return NextResponse.json(updated);
  } catch (err) {
    return handleApiError(err);
  }
}
