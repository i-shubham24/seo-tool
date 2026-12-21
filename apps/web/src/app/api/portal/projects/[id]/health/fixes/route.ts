import { NextResponse } from 'next/server';
import { getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadSiteHealthFixes } from '@/lib/site-health';

/**
 * GET — grouped fix list (problem → solution → affected pages) for the latest completed
 * audit. Read-only and $0: serves stored crawl results to agency and client roles (RLS-scoped).
 */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const { ctx } = await getTenantDb(req);
    const data = await loadSiteHealthFixes(ctx, projectId);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
