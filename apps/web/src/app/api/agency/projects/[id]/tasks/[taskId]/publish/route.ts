import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { decryptSecret } from '@seo/db/crypto';
import {
  cmsPublishLog,
  member,
  projectAnnotations,
  projectCmsConnections,
  projects,
  seoTasks,
  type AppRole,
} from '@seo/db/schema';
import { CmsPublishError, publishToCms, PublishPayloadSchema } from '@seo/providers';
import { AuthError, BadRequestError, handleApiError, requireSession } from '@/lib/rbac';
import { canUseCmsPublishing, evaluatePublishGate, isUrlOnProjectDomain } from '@/lib/cms-policy';
import { uuidParamSchema } from '@/lib/schemas';

type Ctx = { params: Promise<{ id: string; taskId: string }> };

async function parseIds(context: Ctx) {
  const { id, taskId } = await context.params;
  return { projectId: uuidParamSchema.parse(id), taskId: uuidParamSchema.parse(taskId) };
}

/**
 * PUT — agency staff: set the exact title / meta / JSON-LD this task will publish.
 * Changing the payload resets approval so the client always approves what ships,
 * and makes the task client-visible so the client admin can review it.
 */
export async function PUT(req: Request, context: Ctx) {
  try {
    const { projectId, taskId } = await parseIds(context);
    const ctx = await requireSession(req);
    if (!canUseCmsPublishing(ctx.role)) throw new AuthError(403, 'Forbidden: Agency role required');
    const payload = PublishPayloadSchema.parse(await req.json());

    const task = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [proj] = await tx
          .select({ normalizedDomain: projects.normalizedDomain })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!proj) throw new AuthError(404, 'Project not found');
        if (!isUrlOnProjectDomain(payload.targetUrl, proj.normalizedDomain)) {
          throw new BadRequestError(`Target URL must be on ${proj.normalizedDomain}`);
        }
        const [existing] = await tx
          .select({ publishPayloadJson: seoTasks.publishPayloadJson })
          .from(seoTasks)
          .where(and(eq(seoTasks.id, taskId), eq(seoTasks.projectId, projectId)));
        if (!existing) throw new AuthError(404, 'Task not found');

        const changed = JSON.stringify(existing.publishPayloadJson ?? null) !== JSON.stringify(payload);
        const [row] = await tx
          .update(seoTasks)
          .set({
            publishPayloadJson: payload,
            targetUrl: payload.targetUrl,
            clientVisible: true,
            ...(changed ? { approvalStatus: 'pending', approvedByUserId: null, approvedAt: null } : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(seoTasks.id, taskId), eq(seoTasks.projectId, projectId)))
          .returning({
            id: seoTasks.id,
            approvalStatus: seoTasks.approvalStatus,
            publishPayloadJson: seoTasks.publishPayloadJson,
          });
        return row;
      }
    );

    return NextResponse.json({ task });
  } catch (err) {
    return handleApiError(err);
  }
}

const publishSchema = z.object({
  dryRun: z.boolean().default(true),
  confirmOverride: z.boolean().default(false),
});

/**
 * POST — agency staff: preview (dryRun) or publish the task's approved payload.
 * Live publishing requires client_admin approval or an explicit super-admin override.
 */
export async function POST(req: Request, context: Ctx) {
  try {
    const { projectId, taskId } = await parseIds(context);
    const ctx = await requireSession(req);
    if (!canUseCmsPublishing(ctx.role)) throw new AuthError(403, 'Client roles cannot publish to a CMS.');
    const body = publishSchema.parse(await req.json().catch(() => ({})));
    const tenant = { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role };

    const prep = await withTenantContext(tenant, async (tx) => {
      const [proj] = await tx
        .select({ id: projects.id, organizationId: projects.organizationId, normalizedDomain: projects.normalizedDomain })
        .from(projects)
        .where(eq(projects.id, projectId));
      if (!proj) throw new AuthError(404, 'Project not found');

      const [task] = await tx
        .select()
        .from(seoTasks)
        .where(and(eq(seoTasks.id, taskId), eq(seoTasks.projectId, projectId)));
      if (!task) throw new AuthError(404, 'Task not found');

      const [conn] = await tx
        .select()
        .from(projectCmsConnections)
        .where(eq(projectCmsConnections.projectId, projectId));

      let approverRole: AppRole | null = null;
      if (task.approvedByUserId) {
        const [m] = await tx
          .select({ role: member.role })
          .from(member)
          .where(and(eq(member.userId, task.approvedByUserId), eq(member.organizationId, proj.organizationId)));
        approverRole = (m?.role as AppRole | undefined) ?? null;
      }
      return { proj, task, conn, approverRole };
    });

    const { proj, task, conn, approverRole } = prep;
    if (!conn) throw new BadRequestError('Connect WordPress or Shopify for this project first.');
    if (conn.status === 'disabled') throw new BadRequestError('The CMS connection is disabled.');

    const payloadParse = PublishPayloadSchema.safeParse(task.publishPayloadJson);
    if (!payloadParse.success) throw new BadRequestError('This task has no proposed changes to publish yet.');
    const payload = payloadParse.data;
    if (!isUrlOnProjectDomain(payload.targetUrl, proj.normalizedDomain)) {
      throw new BadRequestError(`Target URL must be on ${proj.normalizedDomain}`);
    }

    let basis: 'client_approved' | 'super_admin_override' | null = null;
    if (!body.dryRun) {
      const gate = evaluatePublishGate({
        role: ctx.role,
        approvalStatus: task.approvalStatus,
        approverRole,
        confirmOverride: body.confirmOverride,
      });
      if (!gate.allowed) {
        return NextResponse.json({ error: gate.reason, needsOverride: gate.status === 409 }, { status: gate.status });
      }
      basis = gate.basis;
    }

    const credentials: unknown = JSON.parse(
      decryptSecret({
        encryptedRefreshToken: conn.encryptedCredentials,
        encryptionIv: conn.encryptionIv,
        encryptionAuthTag: conn.encryptionAuthTag,
      })
    );
    const config = {
      cmsType: conn.cmsType,
      siteUrl: conn.siteUrl,
      seoPlugin: conn.seoPlugin,
      credentials: credentials as never,
    };

    try {
      const result = await publishToCms(config, payload, { dryRun: body.dryRun });
      if (result.dryRun || !basis) {
        return NextResponse.json({ preview: result });
      }

      const logged = await withTenantContext(tenant, async (tx) => {
        const fields = result.changes.map((c) => c.field).join(', ');
        const [annotation] = await tx
          .insert(projectAnnotations)
          .values({
            organizationId: proj.organizationId,
            projectId,
            annotationDate: new Date().toISOString().slice(0, 10),
            title: `Published ${fields} to ${new URL(payload.targetUrl).pathname}`,
            description: `Auto-published to ${conn.cmsType} from task "${task.title}"${
              basis === 'super_admin_override' ? ' (super admin override)' : ' after client approval'
            }.`,
            category: 'seo_fix',
            clientVisible: true,
            createdByUserId: ctx.user.id,
          })
          .returning({ id: projectAnnotations.id });
        const [entry] = await tx
          .insert(cmsPublishLog)
          .values({
            organizationId: proj.organizationId,
            projectId,
            connectionId: conn.id,
            taskId,
            cmsType: conn.cmsType,
            targetUrl: payload.targetUrl,
            cmsObjectType: result.target.objectType,
            cmsObjectId: result.target.objectId,
            changesJson: result.changes,
            status: 'published',
            approvalBasis: basis!,
            annotationId: annotation?.id ?? null,
            publishedByUserId: ctx.user.id,
          })
          .returning({ id: cmsPublishLog.id, createdAt: cmsPublishLog.createdAt });
        return { logId: entry?.id, annotationId: annotation?.id };
      });

      return NextResponse.json({ published: result, ...logged });
    } catch (err) {
      const message = err instanceof CmsPublishError ? err.message : 'The CMS request failed.';
      if (!body.dryRun && basis) {
        await withTenantContext(tenant, async (tx) => {
          await tx.insert(cmsPublishLog).values({
            organizationId: proj.organizationId,
            projectId,
            connectionId: conn.id,
            taskId,
            cmsType: conn.cmsType,
            targetUrl: payload.targetUrl,
            changesJson: [],
            status: 'failed',
            errorMessage: message.slice(0, 500),
            approvalBasis: basis!,
            publishedByUserId: ctx.user.id,
          });
          if (err instanceof CmsPublishError && err.code === 'auth_failed' && ctx.role === 'agency_super_admin') {
            await tx
              .update(projectCmsConnections)
              .set({ status: 'error', lastError: message.slice(0, 500), updatedAt: new Date() })
              .where(eq(projectCmsConnections.id, conn.id));
          }
        });
      }
      return NextResponse.json({ error: message }, { status: 422 });
    }
  } catch (err) {
    return handleApiError(err);
  }
}
