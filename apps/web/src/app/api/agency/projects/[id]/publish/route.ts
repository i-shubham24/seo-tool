import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getPublicationStatus, publishToClient, PublishTooSoonError } from '@/lib/client-publication';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/** GET — what the client sees now, and what a Publish press would include. Agency only. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    return NextResponse.json(await getPublicationStatus(ctx, projectId));
  } catch (err) {
    return handleApiError(err);
  }
}

const publishBodySchema = z.object({ confirm: z.literal(true) });

/**
 * POST — freeze the current results into a new publication the client portal will show.
 * Agency only, $0: reads stored data, never calls live or paid providers.
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    publishBodySchema.parse(await req.json().catch(() => ({})));
    const pub = await publishToClient(ctx, projectId);
    const status = await getPublicationStatus(ctx, projectId);
    return NextResponse.json({ published: true, publishedAt: pub.publishedAt, sections: pub.sections, status });
  } catch (err) {
    if (err instanceof PublishTooSoonError) return NextResponse.json({ error: err.message }, { status: 409 });
    return handleApiError(err);
  }
}
