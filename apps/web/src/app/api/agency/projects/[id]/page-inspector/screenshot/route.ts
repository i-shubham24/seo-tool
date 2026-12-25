import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { and, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { pageInspections } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { getReportsStorageDir } from '@/lib/report-storage';
import { uuidParamSchema } from '@/lib/schemas';

const fileSchema = z.string().regex(/^inspections\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/\d{1,2}-(mobile|desktop)\.jpg$/);

/** Serves a Page Inspector screenshot. Agency only; the file must belong to a row this user can read. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const file = fileSchema.parse(new URL(req.url).searchParams.get('file') ?? '');
    if (!file.startsWith(`inspections/${projectId}/`)) throw new AuthError(404, 'Screenshot not found');

    const owned = await withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
      const [row] = await tx
        .select({ id: pageInspections.id })
        .from(pageInspections)
        .where(
          and(
            eq(pageInspections.projectId, projectId),
            or(eq(pageInspections.screenshotMobile, file), eq(pageInspections.screenshotDesktop, file))
          )
        )
        .limit(1);
      return Boolean(row);
    });
    if (!owned) throw new AuthError(404, 'Screenshot not found');

    const root = getReportsStorageDir();
    const full = path.resolve(root, file);
    if (!full.startsWith(root + path.sep)) throw new AuthError(404, 'Screenshot not found');
    const bytes = await fs.readFile(full).catch(() => null);
    if (!bytes) throw new AuthError(404, 'Screenshot no longer stored (only the last 3 runs are kept)');
    return new NextResponse(new Uint8Array(bytes), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
