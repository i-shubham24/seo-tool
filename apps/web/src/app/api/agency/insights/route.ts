import { NextResponse } from 'next/server';
import { loadOrgInsights } from '@/lib/insights/load';
import { getTenantDb, handleApiError, requireAgencyRole } from '@/lib/rbac';

/** GET — agency staff: top insights across all active projects in the current organization. */
export async function GET(req: Request) {
  try {
    const ctx = await requireAgencyRole(req);
    const { run } = await getTenantDb(req);
    const insights = await run((tx) => loadOrgInsights(tx, ctx.orgId, { limit: 12 }));
    return NextResponse.json({ insights });
  } catch (err) {
    return handleApiError(err);
  }
}
