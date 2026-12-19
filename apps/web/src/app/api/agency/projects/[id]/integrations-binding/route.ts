import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { agencyIntegrations, projects } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const bindingSchema = z.object({
  googleAgencyIntegrationId: z.string().uuid().nullable().optional(),
  bingAgencyIntegrationId: z.string().uuid().nullable().optional(),
  gscPropertyUri: z.string().trim().max(255).nullable().optional(),
  ga4PropertyId: z.string().trim().max(120).nullable().optional(),
  bingSiteUrl: z.string().trim().max(255).nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = bindingSchema.parse(await req.json());

    const updated = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(eq(projects.id, projectId))
          .limit(1);

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        if (body.googleAgencyIntegrationId) {
          const [gRow] = await tx
            .select({ id: agencyIntegrations.id, provider: agencyIntegrations.provider })
            .from(agencyIntegrations)
            .where(eq(agencyIntegrations.id, body.googleAgencyIntegrationId))
            .limit(1);
          if (!gRow || gRow.provider !== 'google') {
            return { invalidBinding: 'Invalid Google shared integration ID' as const };
          }
        }

        if (body.bingAgencyIntegrationId) {
          const [bRow] = await tx
            .select({ id: agencyIntegrations.id, provider: agencyIntegrations.provider })
            .from(agencyIntegrations)
            .where(eq(agencyIntegrations.id, body.bingAgencyIntegrationId))
            .limit(1);
          if (!bRow || bRow.provider !== 'bing') {
            return { invalidBinding: 'Invalid Bing shared integration ID' as const };
          }
        }

        const [row] = await tx
          .update(projects)
          .set({
            ...(body.googleAgencyIntegrationId !== undefined
              ? { googleAgencyIntegrationId: body.googleAgencyIntegrationId }
              : {}),
            ...(body.bingAgencyIntegrationId !== undefined
              ? { bingAgencyIntegrationId: body.bingAgencyIntegrationId }
              : {}),
            ...(body.gscPropertyUri !== undefined
              ? { gscPropertyUri: body.gscPropertyUri || null }
              : {}),
            ...(body.ga4PropertyId !== undefined
              ? { ga4PropertyId: body.ga4PropertyId || null }
              : {}),
            ...(body.bingSiteUrl !== undefined
              ? { bingSiteUrl: body.bingSiteUrl || null }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(projects.id, project.id))
          .returning({
            id: projects.id,
            googleAgencyIntegrationId: projects.googleAgencyIntegrationId,
            bingAgencyIntegrationId: projects.bingAgencyIntegrationId,
            gscPropertyUri: projects.gscPropertyUri,
            ga4PropertyId: projects.ga4PropertyId,
            bingSiteUrl: projects.bingSiteUrl,
          });

        return { invalidBinding: null, project: row };
      }
    );

    if (updated.invalidBinding) {
      return NextResponse.json({ error: updated.invalidBinding }, { status: 400 });
    }

    return NextResponse.json({ project: updated.project });
  } catch (err) {
    return handleApiError(err);
  }
}
