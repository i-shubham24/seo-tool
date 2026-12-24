import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePublication } from '@/lib/client-publication';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { getReportsStorageDir } from '@/lib/report-storage';
import { uuidParamSchema } from '@/lib/schemas';

const fileSchema = z.string().regex(/^inspections\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/\d{1,2}-(mobile|desktop)\.jpg$/);

/** Serves a screenshot of the published Page check batch only. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const { ctx } = await getTenantDb(req);
    const file = fileSchema.parse(new URL(req.url).searchParams.get('file') ?? '');
    const pub = await requirePublication(ctx, projectId);
    if (!pub.pageCheckBatchId || !file.startsWith(`inspections/${projectId}/${pub.pageCheckBatchId}/`)) {
      throw new AuthError(404, 'Screenshot not found');
    }
    const root = getReportsStorageDir();
    const full = path.resolve(root, file);
    if (!full.startsWith(root + path.sep)) throw new AuthError(404, 'Screenshot not found');
    const bytes = await fs.readFile(full).catch(() => null);
    if (!bytes) throw new AuthError(404, 'Screenshot not found');
    return new NextResponse(new Uint8Array(bytes), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
