import { and, desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  securityAuditRuns,
  securityChecklistItems,
  securityPublications,
} from '@seo/db/schema';
import { AuthError, handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { assertSuperAdminProject } from '@/lib/security-server';

export const dynamic = 'force-dynamic';

const PublishSchema = z.object({
  runId: z.string().uuid().optional(),
  publishedToClient: z.boolean().default(true),
  executiveSummary: z.string().max(2000).optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const body = PublishSchema.parse(await req.json());

    const pub = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [run] = body.runId
          ? await tx
              .select()
              .from(securityAuditRuns)
              .where(
                and(
                  eq(securityAuditRuns.id, body.runId),
                  eq(securityAuditRuns.projectId, project.id)
                )
              )
              .limit(1)
          : await tx
              .select()
              .from(securityAuditRuns)
              .where(
                and(
                  eq(securityAuditRuns.projectId, project.id),
                  eq(securityAuditRuns.status, 'completed')
                )
              )
              .orderBy(desc(securityAuditRuns.completedAt))
              .limit(1);

        if (!run || run.overallScore === null || !run.grade) {
          throw new AuthError(404, 'No completed security audit run found to publish');
        }

        const prodItems = await tx
          .select({ status: securityChecklistItems.status })
          .from(securityChecklistItems)
          .where(
            and(
              eq(securityChecklistItems.projectId, project.id),
              eq(securityChecklistItems.checklistScope, 'production_103')
            )
          );

        const passedCount = prodItems.filter((i) => i.status === 'pass').length;

        const [inserted] = await tx
          .insert(securityPublications)
          .values({
            organizationId: ctx.orgId,
            projectId: project.id,
            runId: run.id,
            overallScore: run.overallScore,
            grade: run.grade,
            categoryScoresJson: run.categoryScoresJson,
            checklistPassedCount: passedCount,
            checklistTotalCount: prodItems.length || 103,
            executiveSummary: body.executiveSummary ?? null,
            publishedToClient: body.publishedToClient,
            publishedByUserId: ctx.user.id,
          })
          .returning();

        return inserted;
      }
    );

    return NextResponse.json({ publication: pub }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
