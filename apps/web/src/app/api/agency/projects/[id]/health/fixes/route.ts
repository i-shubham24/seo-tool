import { NextResponse } from 'next/server';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadSiteHealthFixes } from '@/lib/site-health';

/** GET — live grouped fix list for the latest completed audit (agency screens). */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    return NextResponse.json(await loadSiteHealthFixes(ctx, projectId));
  } catch (err) {
    return handleApiError(err);
  }
}
