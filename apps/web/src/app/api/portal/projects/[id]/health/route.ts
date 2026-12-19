import { NextResponse } from 'next/server';
import { getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadSiteHealthSummary } from '@/lib/site-health';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { ctx } = await getTenantDb(req);
    const summary = await loadSiteHealthSummary(ctx, projectId);
    return NextResponse.json(summary);
  } catch (err) {
    return handleApiError(err);
  }
}
