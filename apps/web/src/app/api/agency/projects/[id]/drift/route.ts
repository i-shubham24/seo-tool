import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects, seoDriftBaselines } from '@seo/db/schema';
import {
  captureSeoContract,
  diffSeoContracts,
  type SeoContract,
} from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { deleteByIdSchema, uuidParamSchema } from '@/lib/schemas';

const driftRequestSchema = z.object({
  targetUrl: z.string().url(),
  resetBaseline: z.boolean().default(false),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const baselines = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(seoDriftBaselines)
          .where(eq(seoDriftBaselines.projectId, projectId))
          .orderBy(desc(seoDriftBaselines.driftDetected), desc(seoDriftBaselines.lastCheckedAt))
    );

    return NextResponse.json({ baselines });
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
    const body = driftRequestSchema.parse(await req.json());

    const captured = await captureSeoContract(body.targetUrl);
    if (!captured.reachable) {
      return NextResponse.json(
        { error: captured.note ?? 'Could not reach target URL' },
        { status: 400 }
      );
    }

    const saved = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const [existing] = await tx
          .select()
          .from(seoDriftBaselines)
          .where(
            and(
              eq(seoDriftBaselines.projectId, projectId),
              eq(seoDriftBaselines.targetUrl, body.targetUrl)
            )
          );

        if (!existing || body.resetBaseline) {
          const [row] = await tx
            .insert(seoDriftBaselines)
            .values({
              organizationId: project.organizationId,
              projectId,
              targetUrl: body.targetUrl,
              baselineJson: captured.contract,
              latestJson: captured.contract,
              driftDetected: false,
              driftSummaryJson: [],
              lastCheckedAt: new Date(),
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: [seoDriftBaselines.projectId, seoDriftBaselines.targetUrl],
              set: {
                baselineJson: captured.contract,
                latestJson: captured.contract,
                driftDetected: false,
                driftSummaryJson: [],
                lastCheckedAt: new Date(),
                updatedAt: new Date(),
              },
            })
            .returning();
          return row;
        }

        const findings = diffSeoContracts(
          existing.baselineJson as SeoContract,
          captured.contract
        );

        const [updated] = await tx
          .update(seoDriftBaselines)
          .set({
            latestJson: captured.contract,
            driftDetected: findings.length > 0,
            driftSummaryJson: findings,
            lastCheckedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(seoDriftBaselines.id, existing.id))
          .returning();

        return updated;
      }
    );

    return NextResponse.json({ baseline: saved }, { status: 201 });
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
    const body = deleteByIdSchema.parse(await req.json());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .delete(seoDriftBaselines)
          .where(
            and(
              eq(seoDriftBaselines.id, body.id),
              eq(seoDriftBaselines.projectId, projectId)
            )
          )
    );

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
