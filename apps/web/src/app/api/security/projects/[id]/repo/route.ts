import { and, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { encryptSecret, withTenantContext } from '@seo/db';
import { securityRepoConnections } from '@seo/db/schema';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { assertSuperAdminProject } from '@/lib/security-server';

export const dynamic = 'force-dynamic';

const UpsertRepoSchema = z.object({
  provider: z.enum(['github', 'gitlab', 'upload']).default('github'),
  repoRole: z.enum(['fullstack', 'frontend', 'backend', 'infra']).default('fullstack'),
  repoLabel: z.string().max(80).optional(),
  repoUrl: z
    .string()
    .url()
    .refine((u) => {
      const parsed = new URL(u);
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
    }, 'Use a clean HTTPS repository URL without embedded credentials.'),
  defaultBranch: z.string().min(1).max(100).default('main'),
  isPrivate: z.boolean().default(false),
  accessToken: z.string().min(4).max(500).optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);

    const rows = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        tx
          .select({
            id: securityRepoConnections.id,
            provider: securityRepoConnections.provider,
            repoRole: securityRepoConnections.repoRole,
            repoLabel: securityRepoConnections.repoLabel,
            repoUrl: securityRepoConnections.repoUrl,
            defaultBranch: securityRepoConnections.defaultBranch,
            isPrivate: securityRepoConnections.isPrivate,
            lastScannedCommit: securityRepoConnections.lastScannedCommit,
            lastScannedAt: securityRepoConnections.lastScannedAt,
            lastError: securityRepoConnections.lastError,
            hasToken: securityRepoConnections.encryptedToken,
          })
          .from(securityRepoConnections)
          .where(eq(securityRepoConnections.projectId, project.id))
    );

    const repoConnections = rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      repoRole: r.repoRole,
      repoLabel: r.repoLabel,
      repoUrl: r.repoUrl,
      defaultBranch: r.defaultBranch,
      isPrivate: r.isPrivate,
      tokenConfigured: Boolean(r.hasToken),
      lastScannedCommit: r.lastScannedCommit,
      lastScannedAt: r.lastScannedAt,
      lastError: r.lastError,
    }));

    return NextResponse.json({
      repoConnections,
      repoConnection: repoConnections[0] ?? null,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const body = UpsertRepoSchema.parse(await req.json());
    const normalizedRepoUrl = body.repoUrl
      .trim()
      .replace(/\/+$/, '')
      .replace(/\.git$/i, '');

    const encrypted = body.accessToken ? encryptSecret(body.accessToken) : null;

    const [saved] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        tx
          .insert(securityRepoConnections)
          .values({
            organizationId: ctx.orgId,
            projectId: project.id,
            provider: body.provider,
            repoRole: body.repoRole,
            repoLabel: body.repoLabel?.trim() || null,
            repoUrl: normalizedRepoUrl,
            defaultBranch: body.defaultBranch,
            isPrivate: body.isPrivate,
            encryptedToken: encrypted?.encryptedRefreshToken ?? null,
            encryptionIv: encrypted?.encryptionIv ?? null,
            encryptionAuthTag: encrypted?.encryptionAuthTag ?? null,
            createdByUserId: ctx.user.id,
          })
          .onConflictDoUpdate({
            target: [securityRepoConnections.projectId, securityRepoConnections.repoUrl],
            set: {
              provider: body.provider,
              repoRole: body.repoRole,
              repoLabel: body.repoLabel?.trim() || null,
              defaultBranch: body.defaultBranch,
              isPrivate: body.isPrivate,
              ...(encrypted
                ? {
                    encryptedToken: encrypted.encryptedRefreshToken,
                    encryptionIv: encrypted.encryptionIv,
                    encryptionAuthTag: encrypted.encryptionAuthTag,
                  }
                : {}),
              updatedAt: new Date(),
            },
          })
          .returning({
            id: securityRepoConnections.id,
            provider: securityRepoConnections.provider,
            repoRole: securityRepoConnections.repoRole,
            repoLabel: securityRepoConnections.repoLabel,
            repoUrl: securityRepoConnections.repoUrl,
            defaultBranch: securityRepoConnections.defaultBranch,
            isPrivate: securityRepoConnections.isPrivate,
          })
    );

    return NextResponse.json({
      repoConnection: {
        ...saved,
        tokenConfigured: Boolean(encrypted),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const repoId = new URL(req.url).searchParams.get('repoId');

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        repoId
          ? tx
              .delete(securityRepoConnections)
              .where(
                and(
                  eq(securityRepoConnections.projectId, project.id),
                  eq(securityRepoConnections.id, repoId)
                )
              )
          : tx
              .delete(securityRepoConnections)
              .where(eq(securityRepoConnections.projectId, project.id))
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
