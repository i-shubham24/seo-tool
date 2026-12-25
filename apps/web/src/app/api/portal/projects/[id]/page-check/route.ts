import { NextResponse } from 'next/server';
import { loadPublishedPageCheck, requirePublication } from '@/lib/client-publication';
import { getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/** GET — the published Page check batch (frozen copy, client-safe: no AI cost or model). */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const { ctx } = await getTenantDb(req);
    const pub = await requirePublication(ctx, projectId);
    const pages = await loadPublishedPageCheck(ctx, pub);
    return NextResponse.json({ pages, running: false, publishedAt: pub.publishedAt });
  } catch (err) {
    return handleApiError(err);
  }
}
