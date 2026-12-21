import { NextResponse } from 'next/server';
import { loadProAnalytics } from '@/lib/pro-analytics';
import { getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/**
 * Strictly $0 read-only PostgreSQL Pro Analytics feed for client portal.
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { ctx } = await getTenantDb(req);
    const data = await loadProAnalytics(ctx, projectId);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
