import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ensureProjectSecurityChecklistSeeded, withTenantContext } from '@seo/db';
import { securityAuditRuns } from '@seo/db/schema';
import { enqueueSecurityAudit } from '@/lib/queues';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';
import {
  assertSuperAdminProject,
  executeInlineSecurityScan,
  loadProjectSecurityWorkspace,
} from '@/lib/security-server';

export const dynamic = 'force-dynamic';

const StartAuditSchema = z.object({
  scanType: z.enum(['live', 'repo', 'full']).default('live'),
  mode: z.enum(['inline', 'queued']).default('inline'),
  inlineFiles: z
    .array(
      z.object({
        path: z.string().min(1).max(300),
        content: z.string().max(512 * 1024),
      })
    )
    .max(30)
    .optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const data = await loadProjectSecurityWorkspace(ctx, id);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const body = StartAuditSchema.parse(await req.json());

    // Connected private/public GitHub repo cloning always runs asynchronously in BullMQ worker
    const mustQueue =
      body.mode === 'queued' ||
      ((body.scanType === 'repo' || body.scanType === 'full') &&
        (!body.inlineFiles || body.inlineFiles.length === 0));

    if (!mustQueue) {
      const result = await executeInlineSecurityScan({
        ctx,
        project,
        scanType: body.scanType,
        inlineFiles: body.inlineFiles,
      });
      return NextResponse.json(result, { status: 201 });
    }

    const [created] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        await ensureProjectSecurityChecklistSeeded(tx, ctx.orgId, project.id);
        return tx
          .insert(securityAuditRuns)
          .values({
            organizationId: ctx.orgId,
            projectId: project.id,
            scanType: body.scanType,
            triggerSource: 'manual',
            status: 'queued',
            createdByUserId: ctx.user.id,
          })
          .returning({ id: securityAuditRuns.id });
      }
    );

    const jobId = await enqueueSecurityAudit({
      runId: created!.id,
      projectId: project.id,
      organizationId: ctx.orgId,
      userId: ctx.user.id,
      scanType: body.scanType,
      inlineFiles: body.inlineFiles,
    });

    return NextResponse.json(
      { runId: created!.id, jobId, status: 'queued' },
      { status: 202 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
