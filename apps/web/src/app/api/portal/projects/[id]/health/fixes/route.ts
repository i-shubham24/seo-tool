import { NextResponse } from 'next/server';
import { getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadSiteHealthFixes } from '@/lib/site-health';
import { requirePublication } from '@/lib/client-publication';

/**
 * GET — grouped fix list (problem → solution → affected pages) for the latest completed
 * audit. Read-only and $0: serves stored crawl results to agency and client roles (RLS-scoped).
 */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const { ctx } = await getTenantDb(req);
    // Frozen copy (spec 14): fixes for the published audit run only.
    const pub = await requirePublication(ctx, projectId);
    const data = pub.auditRunId
      ? await loadSiteHealthFixes(ctx, projectId, { auditRunId: pub.auditRunId })
      : { auditRunId: null, fixes: [] };
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
