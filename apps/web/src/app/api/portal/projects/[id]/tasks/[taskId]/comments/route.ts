import { NextResponse } from 'next/server';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { seoTasks, taskComments } from '@seo/db/schema';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const commentBodySchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; taskId: string }> }
) {
  try {
    const { id, taskId } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const validTaskId = uuidParamSchema.parse(taskId);
    const { ctx } = await getTenantDb(req);

    const comments = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [task] = await tx
          .select({ id: seoTasks.id })
          .from(seoTasks)
          .where(and(eq(seoTasks.id, validTaskId), eq(seoTasks.projectId, projectId)));
        if (!task) throw new AuthError(404, 'Task not found');

        return tx
          .select({
            id: taskComments.id,
            authorName: taskComments.authorName,
            authorRole: taskComments.authorRole,
            body: taskComments.body,
            createdAt: taskComments.createdAt,
          })
          .from(taskComments)
          .where(eq(taskComments.taskId, validTaskId))
          .orderBy(asc(taskComments.createdAt));
      }
    );

    return NextResponse.json({ comments });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * Only agency staff or client_admin may comment on client-visible tasks.
 * client_viewer receives HTTP 403 strictly on the server.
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
      throw new AuthError(403, 'Read-only viewers cannot post comments');
    }

    const payload = commentBodySchema.parse(await req.json());

    const comment = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [task] = await tx
          .select({
            id: seoTasks.id,
            organizationId: seoTasks.organizationId,
            clientVisible: seoTasks.clientVisible,
          })
          .from(seoTasks)
          .where(and(eq(seoTasks.id, validTaskId), eq(seoTasks.projectId, projectId)));
        if (!task || (ctx.role === 'client_admin' && !task.clientVisible)) {
          throw new AuthError(404, 'Task not found');
        }

        const [row] = await tx
          .insert(taskComments)
          .values({
            organizationId: task.organizationId,
            projectId,
            taskId: validTaskId,
            authorUserId: ctx.user.id,
            authorName: ctx.user.name,
            authorRole: ctx.role,
            body: payload.body,
          })
          .returning({
            id: taskComments.id,
            authorName: taskComments.authorName,
            authorRole: taskComments.authorRole,
            body: taskComments.body,
            createdAt: taskComments.createdAt,
          });
        return row;
      }
    );

    return NextResponse.json({ comment }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
