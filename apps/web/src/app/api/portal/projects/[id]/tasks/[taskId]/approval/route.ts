import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { seoTasks } from '@seo/db/schema';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const approvalSchema = z.object({
  approvalStatus: z.enum(['pending', 'approved', 'changes_requested']),
});

/**
 * Allows client_admin (and agency staff) to approve or request changes on a client-visible sprint task.
 * Strictly blocked (HTTP 403) for client_viewer.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string; taskId: string }> }
) {
  try {
    const { id, taskId } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const validTaskId = uuidParamSchema.parse(taskId);
    const { ctx } = await getTenantDb(req);

    if (ctx.role === 'client_viewer') {
      throw new AuthError(403, 'Read-only viewers cannot approve tasks');
    }

    const body = approvalSchema.parse(await req.json());

    const updated = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [task] = await tx
          .select({ id: seoTasks.id, clientVisible: seoTasks.clientVisible })
          .from(seoTasks)
          .where(and(eq(seoTasks.id, validTaskId), eq(seoTasks.projectId, projectId)));
        if (!task || (ctx.role === 'client_admin' && !task.clientVisible)) {
          throw new AuthError(404, 'Task not found');
        }

        const [row] = await tx
          .update(seoTasks)
          .set({
            approvalStatus: body.approvalStatus,
            approvedByUserId: body.approvalStatus === 'pending' ? null : ctx.user.id,
            approvedAt: body.approvalStatus === 'pending' ? null : new Date(),
            updatedAt: new Date(),
          })
          .where(and(eq(seoTasks.id, validTaskId), eq(seoTasks.projectId, projectId)))
          .returning({
            id: seoTasks.id,
            approvalStatus: seoTasks.approvalStatus,
            approvedAt: seoTasks.approvedAt,
          });
        return row;
      }
    );

    return NextResponse.json({ task: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
