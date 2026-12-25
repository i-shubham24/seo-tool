import { NextResponse } from 'next/server';
import { loadAnalyticsVisualsWithBreakdowns } from '@/lib/analytics-visuals';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const data = await loadAnalyticsVisualsWithBreakdowns(ctx, projectId);
    if (!data) throw new AuthError(404, 'Project not found');

    return NextResponse.json({
      topQueries: data.topQueries,
      topPages: data.topPages,
      channels: data.channels,
      countries: data.countries,
      devices: data.devices,
      liveSourceNote: data.liveSourceNote,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
