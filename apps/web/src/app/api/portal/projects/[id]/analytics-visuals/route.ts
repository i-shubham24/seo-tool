import { NextResponse } from 'next/server';
import { loadDbAnalyticsVisuals } from '@/lib/analytics-visuals';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/**
 * Strictly $0 read-only PostgreSQL analytics dataset for client portal charts.
 * Never calls live external APIs on behalf of client roles.
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { ctx } = await getTenantDb(req);

    const dbData = await loadDbAnalyticsVisuals(ctx, projectId);
    if (!dbData) throw new AuthError(404, 'Project not found');

    const totalClicks = dbData.topQueries.reduce((s, q) => s + q.clicks, 0);
    const totalImpr = dbData.topQueries.reduce((s, q) => s + q.impressions, 0);

    return NextResponse.json({
      topQueries: dbData.topQueries,
      topPages: dbData.topPages,
      channels: [],
      countries:
        dbData.countries.length > 0
          ? dbData.countries.map((c) => ({
              country: c.code,
              code: c.code,
              clicks: c.clicks,
              impressions: c.impressions,
            }))
          : [
              {
                country: dbData.project.targetCountry,
                code: dbData.project.targetCountry,
                clicks: totalClicks,
                impressions: totalImpr,
              },
            ],
      devices: [],
      liveSourceNote: 'Search Console clicks by country, last 28 days.',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
