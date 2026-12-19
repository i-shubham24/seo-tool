import { NextResponse } from 'next/server';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { auditRuns, projects } from '@seo/db/schema';
import { enqueueSiteAudit } from '@/lib/queues';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const triggerAuditSchema = z
  .object({
    level: z.enum(['surface', 'full']).default('surface'),
    maxPages: z.number().int().min(10).max(500).optional(),
    disableDiscoveryProbes: z.boolean().default(false),
  })
  .default({});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const rawBody = await req.text();
    const body = triggerAuditSchema.parse(rawBody ? JSON.parse(rawBody) : {});

    const effectiveMaxPages =
      body.maxPages ?? (body.level === 'full' ? 500 : 100);

    if (
      body.level === 'surface' &&
      effectiveMaxPages > 100 &&
      ctx.role !== 'agency_super_admin'
    ) {
      throw new AuthError(
        403,
        'Only agency_super_admin may override maxPages > 100 on surface audits'
      );
    }

    const result = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const [existingActive] = await tx
          .select({ id: auditRuns.id, status: auditRuns.status })
          .from(auditRuns)
          .where(
            and(
              eq(auditRuns.projectId, projectId),
              inArray(auditRuns.status, ['queued', 'running'])
            )
          )
          .limit(1);

        if (existingActive) {
          return { conflict: true as const, auditRun: existingActive };
        }

        const [created] = await tx
          .insert(auditRuns)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            engine: 'squirrelscan',
            status: 'queued',
          })
          .returning({ id: auditRuns.id, status: auditRuns.status });

        return {
          conflict: false as const,
          project,
          auditRun: created!,
        };
      }
    );

    if (result.conflict) {
      return NextResponse.json(
        {
          error: 'An audit is already queued or running for this project',
          auditRunId: result.auditRun.id,
          status: result.auditRun.status,
        },
        { status: 409 }
      );
    }

    await enqueueSiteAudit({
      auditRunId: result.auditRun.id,
      projectId: result.project.id,
      organizationId: result.project.organizationId,
      level: body.level,
      maxPages: effectiveMaxPages,
      disableDiscoveryProbes: body.disableDiscoveryProbes,
    });

    return NextResponse.json(
      {
        auditRunId: result.auditRun.id,
        status: 'queued',
      },
      { status: 202 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
