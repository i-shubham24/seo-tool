import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import { checkSeoSafetyGuards } from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const SeoGuardCheckSchema = z.object({
  html: z.string().max(500_000).optional(),
  robotsTxt: z.string().max(50_000).optional(),
  canonicalUrl: z.string().max(500).optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = SeoGuardCheckSchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [proj] = await tx
          .select({
            id: projects.id,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!proj) throw new AuthError(404, 'Project not found');
        return proj;
      }
    );

    const guardInputs: Array<{ path: string; content: string }> = [];
    if (body.html) {
      guardInputs.push({ path: 'index.html', content: body.html });
    }
    if (body.robotsTxt) {
      guardInputs.push({ path: 'robots.txt', content: body.robotsTxt });
    }
    if (body.canonicalUrl) {
      guardInputs.push({
        path: 'canonical.html',
        content: `<link rel="canonical" href="${body.canonicalUrl}" />`,
      });
    }
    const guard = checkSeoSafetyGuards(guardInputs);

    return NextResponse.json({
      ...guard,
      domain: project.normalizedDomain,
    });
  } catch (err) {
    return handleApiError(err, { route: '/api/agency/projects/[id]/seo-guard', suite: 'seo' });
  }
}
