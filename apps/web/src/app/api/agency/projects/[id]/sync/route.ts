import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import { enqueueProjectSync } from '@/lib/queues';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const triggerSyncSchema = z
  .object({
    backfillDays: z.number().int().min(1).max(90).default(4),
  })
  .default({});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const rawBody = await req.text();
    const body = triggerSyncSchema.parse(rawBody ? JSON.parse(rawBody) : {});

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    const jobId = await enqueueProjectSync({
      projectId: project.id,
      organizationId: project.organizationId,
      userId: ctx.user.id,
      backfillDays: body.backfillDays,
    });

    return NextResponse.json(
      { queued: true, queue: 'sync-queue', jobId },
      { status: 202 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
