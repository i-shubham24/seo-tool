import { NextResponse } from 'next/server';
import { requirePublication } from '@/lib/client-publication';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/**
 * GET — Search Console charts for the client portal, from the latest publication (spec 14: frozen copy).
 * $0: stored data only; nothing new reaches the client until the agency publishes again.
 */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const { ctx } = await getTenantDb(req);
    const pub = await requirePublication(ctx, projectId);
    const data = pub.snapshot.analyticsVisuals;
    if (data === undefined || data === null) throw new AuthError(404, 'Not published yet');
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
