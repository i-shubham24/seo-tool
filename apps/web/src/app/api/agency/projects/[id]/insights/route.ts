import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { projects } from '@seo/db/schema';
import { loadProjectInsights } from '@/lib/insights/load';
import { AuthError, getTenantDb, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/** GET — agency staff: full insight feed for one project ($0, reads stored results only). */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    await requireAgencyRole(req);
    const { run } = await getTenantDb(req);
    const insights = await run(async (tx) => {
      const [p] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
      if (!p) throw new AuthError(404, 'Project not found');
      return loadProjectInsights(tx, projectId, { isAgency: true });
    });
    return NextResponse.json({ insights });
  } catch (err) {
    return handleApiError(err);
  }
}
