import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { encryptSecret, withTenantContext } from '@seo/db';
import { projectIntegrations, projects } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const upsertIntegrationSchema = z.object({
  provider: z.enum(['google_gsc', 'google_ga4', 'bing_webmaster']),
  refreshTokenOrKey: z.string().min(4, 'Credential is required'),
  propertyIdentifier: z.string().min(2).max(255),
});

const deleteIntegrationSchema = z.object({
  provider: z.enum(['google_gsc', 'google_ga4', 'bing_webmaster']),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const rows = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select({
            id: projectIntegrations.id,
            provider: projectIntegrations.provider,
            status: projectIntegrations.status,
            lastSyncedAt: projectIntegrations.lastSyncedAt,
            lastError: projectIntegrations.lastError,
          })
          .from(projectIntegrations)
          .where(eq(projectIntegrations.projectId, projectId))
    );

    return NextResponse.json({ integrations: rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = upsertIntegrationSchema.parse(await req.json());

    const encrypted = encryptSecret(body.refreshTokenOrKey.trim());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const propertyUpdate =
          body.provider === 'google_gsc'
            ? { gscPropertyUri: body.propertyIdentifier.trim() }
            : body.provider === 'google_ga4'
              ? { ga4PropertyId: body.propertyIdentifier.trim() }
              : { bingSiteUrl: body.propertyIdentifier.trim() };

        await tx
          .update(projects)
          .set({ ...propertyUpdate, updatedAt: new Date() })
          .where(eq(projects.id, projectId));

        await tx
          .insert(projectIntegrations)
          .values({
            organizationId: project.organizationId,
            projectId,
            provider: body.provider,
            encryptedRefreshToken: encrypted.encryptedRefreshToken,
            encryptionIv: encrypted.encryptionIv,
            encryptionAuthTag: encrypted.encryptionAuthTag,
            connectedByUserId: ctx.user.id,
            status: 'connected',
            lastError: null,
          })
          .onConflictDoUpdate({
            target: [projectIntegrations.projectId, projectIntegrations.provider],
            set: {
              encryptedRefreshToken: encrypted.encryptedRefreshToken,
              encryptionIv: encrypted.encryptionIv,
              encryptionAuthTag: encrypted.encryptionAuthTag,
              connectedByUserId: ctx.user.id,
              status: 'connected',
              lastError: null,
              updatedAt: new Date(),
            },
          });
      }
    );

    return NextResponse.json({ connected: true, provider: body.provider });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = deleteIntegrationSchema.parse(await req.json());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .delete(projectIntegrations)
          .where(
            and(
              eq(projectIntegrations.projectId, projectId),
              eq(projectIntegrations.provider, body.provider)
            )
          )
    );

    return NextResponse.json({ disconnected: true });
  } catch (err) {
    return handleApiError(err);
  }
}
