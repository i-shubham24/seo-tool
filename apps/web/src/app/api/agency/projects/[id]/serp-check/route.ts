import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import { enqueueSerpCheck } from '@/lib/queues';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const serpCheckSchema = z
  .object({
    keywordIds: z.array(z.string().uuid()).optional(),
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
    const body = serpCheckSchema.parse(rawBody ? JSON.parse(rawBody) : {});

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    const jobId = await enqueueSerpCheck({
      projectId: project.id,
      keywordIds: body.keywordIds,
    });

    return NextResponse.json(
      { queued: true, queue: 'serp-queue', jobId },
      { status: 202 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
