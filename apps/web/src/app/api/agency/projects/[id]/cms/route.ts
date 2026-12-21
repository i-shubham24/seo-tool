import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { encryptSecret } from '@seo/db/crypto';
import { cmsPublishLog, projectCmsConnections, projects } from '@seo/db/schema';
import {
  assertShopifyAdminUrl,
  CmsPublishError,
  ShopifyCredentialsSchema,
  validateHttpTargetUrl,
  verifyCmsConnection,
  WordPressCredentialsSchema,
} from '@seo/providers';
import { AuthError, BadRequestError, handleApiError, requireSession } from '@/lib/rbac';
import { canManageCmsCredentials, canUseCmsPublishing } from '@/lib/cms-policy';
import { uuidParamSchema } from '@/lib/schemas';

const saveSchema = z.discriminatedUnion('cmsType', [
  z.object({
    cmsType: z.literal('wordpress'),
    siteUrl: z.string().url().max(500),
    seoPlugin: z.enum(['none', 'yoast', 'rankmath']).default('none'),
    credentials: WordPressCredentialsSchema,
  }),
  z.object({
    cmsType: z.literal('shopify'),
    siteUrl: z.string().url().max(500),
    seoPlugin: z.literal('none').default('none'),
    credentials: ShopifyCredentialsSchema,
  }),
]);

function publicView(row: typeof projectCmsConnections.$inferSelect | undefined) {
  if (!row) return null;
  return {
    id: row.id,
    cmsType: row.cmsType,
    siteUrl: row.siteUrl,
    accountLabel: row.accountLabel,
    seoPlugin: row.seoPlugin,
    status: row.status,
    lastVerifiedAt: row.lastVerifiedAt?.toISOString() ?? null,
    lastError: row.lastError,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** GET — agency staff: connection metadata (never secrets) + recent publish log. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireSession(req);
    if (!canUseCmsPublishing(ctx.role)) throw new AuthError(403, 'Forbidden: Agency role required');

    const data = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [conn] = await tx
          .select()
          .from(projectCmsConnections)
          .where(eq(projectCmsConnections.projectId, projectId));
        const log = await tx
          .select({
            id: cmsPublishLog.id,
            taskId: cmsPublishLog.taskId,
            targetUrl: cmsPublishLog.targetUrl,
            status: cmsPublishLog.status,
            errorMessage: cmsPublishLog.errorMessage,
            approvalBasis: cmsPublishLog.approvalBasis,
            changesJson: cmsPublishLog.changesJson,
            createdAt: cmsPublishLog.createdAt,
          })
          .from(cmsPublishLog)
          .where(eq(cmsPublishLog.projectId, projectId))
          .orderBy(desc(cmsPublishLog.createdAt))
          .limit(15);
        return { connection: publicView(conn), log };
      }
    );

    return NextResponse.json({
      ...data,
      canManageCredentials: canManageCmsCredentials(ctx.role),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

/** PUT — agency_super_admin only: verify, encrypt and save (or rotate) credentials. */
export async function PUT(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireSession(req);
    if (!canManageCmsCredentials(ctx.role)) {
      throw new AuthError(403, 'Forbidden: only a super admin can manage CMS credentials');
    }
    const body = saveSchema.parse(await req.json());

    let siteUrl: string;
    if (body.cmsType === 'shopify') {
      siteUrl = assertShopifyAdminUrl(body.siteUrl);
    } else {
      if (!body.siteUrl.startsWith('https://')) {
        throw new BadRequestError('WordPress site URL must use https://');
      }
      siteUrl = (await validateHttpTargetUrl(body.siteUrl)).replace(/\/$/, '');
    }

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [p] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));
        return p;
      }
    );
    if (!project) throw new AuthError(404, 'Project not found');

    let accountLabel: string;
    try {
      ({ accountLabel } = await verifyCmsConnection({
        cmsType: body.cmsType,
        siteUrl,
        seoPlugin: body.seoPlugin,
        credentials: body.credentials,
      }));
    } catch (err) {
      const message =
        err instanceof CmsPublishError ? err.message : 'Could not reach the site to verify the credentials.';
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const enc = encryptSecret(JSON.stringify(body.credentials));
    const values = {
      cmsType: body.cmsType,
      siteUrl,
      accountLabel,
      seoPlugin: body.seoPlugin,
      encryptedCredentials: enc.encryptedRefreshToken,
      encryptionIv: enc.encryptionIv,
      encryptionAuthTag: enc.encryptionAuthTag,
      status: 'active' as const,
      lastVerifiedAt: new Date(),
      lastError: null,
      updatedAt: new Date(),
    };

    const saved = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .insert(projectCmsConnections)
          .values({
            ...values,
            organizationId: project.organizationId,
            projectId,
            createdByUserId: ctx.user.id,
          })
          .onConflictDoUpdate({ target: projectCmsConnections.projectId, set: values })
          .returning();
        return row;
      }
    );

    return NextResponse.json({ connection: publicView(saved) });
  } catch (err) {
    return handleApiError(err);
  }
}

/** DELETE — agency_super_admin only: remove the connection and its encrypted secret. */
export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireSession(req);
    if (!canManageCmsCredentials(ctx.role)) {
      throw new AuthError(403, 'Forbidden: only a super admin can manage CMS credentials');
    }
    await withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, (tx) =>
      tx.delete(projectCmsConnections).where(eq(projectCmsConnections.projectId, projectId))
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
