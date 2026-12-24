import { NextResponse } from 'next/server';
import { getLatestPublication } from '@/lib/client-publication';
import { getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/** GET — when results were last published to this client (no data, just the date and sections). */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const { ctx } = await getTenantDb(req);
    const pub = await getLatestPublication(ctx, projectId);
    return NextResponse.json(pub ? { publishedAt: pub.publishedAt, sections: pub.sections } : { publishedAt: null, sections: [] });
  } catch (err) {
    return handleApiError(err);
  }
}
