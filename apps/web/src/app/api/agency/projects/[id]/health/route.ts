import { NextResponse } from 'next/server';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadSiteHealthSummary } from '@/lib/site-health';

/** GET — live Site Health summary for agency screens (the portal serves the published copy). */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    return NextResponse.json(await loadSiteHealthSummary(ctx, projectId));
  } catch (err) {
    return handleApiError(err);
  }
}
