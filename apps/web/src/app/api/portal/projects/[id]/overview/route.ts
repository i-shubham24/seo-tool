import { NextResponse } from 'next/server';
import { loadProjectOverview } from '@/lib/project-overview';
import { getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { ctx } = await getTenantDb(req);
    const overview = await loadProjectOverview(ctx, projectId);
    return NextResponse.json(overview);
  } catch (err) {
    return handleApiError(err);
  }
}
