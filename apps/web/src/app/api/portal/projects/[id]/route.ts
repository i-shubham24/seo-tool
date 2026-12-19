import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { projects } from '@seo/db/schema';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { ctx, run } = await getTenantDb(req);

    const [project] = await run((tx) =>
      tx.select().from(projects).where(eq(projects.id, projectId))
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    return NextResponse.json({
      organization: ctx.organization,
      role: ctx.role,
      project,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
