import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AiBudgetExceededError } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import { clientReports, projects } from '@seo/db/schema';
import { createWebAiBudgetChecker } from '@/lib/ai-web-ledger';
import { enqueueMonthlyReport } from '@/lib/queues';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const createReportSchema = z
  .object({
    reportType: z.enum(['monthly', 'weekly']).default('weekly'),
    periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    analystNotes: z.string().max(2000).optional(),
  })
  .refine((d) => d.periodStart <= d.periodEnd, {
    message: 'periodStart must be on or before periodEnd',
  });

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const data = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            name: projects.name,
            domain: projects.domain,
            organizationId: projects.organizationId,
          })
          .from(projects)
          .where(eq(projects.id, projectId));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const reports = await tx
          .select()
          .from(clientReports)
          .where(eq(clientReports.projectId, project.id))
          .orderBy(desc(clientReports.periodEnd), desc(clientReports.createdAt));

        return { project, reports };
      }
    );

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
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = createReportSchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            name: projects.name,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    const budgetChecker = createWebAiBudgetChecker();
    const remainingMicroUsd = await budgetChecker.getRemainingMicroUsd(
      project.organizationId
    );
    const minRequiredMicroUsd = 5_000;
    if (remainingMicroUsd < minRequiredMicroUsd) {
      throw new AiBudgetExceededError(project.organizationId, remainingMicroUsd);
    }

    const inserted = await withTenantContext(
      { orgId: project.organizationId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const reportTitle =
          body.reportType === 'weekly'
            ? `Weekly SEO Progress Report (${body.periodStart} to ${body.periodEnd})`
            : `Monthly SEO & AI Visibility Report (${body.periodStart} to ${body.periodEnd})`;

        const [row] = await tx
          .insert(clientReports)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            reportType: body.reportType,
            title: reportTitle,
            periodStart: body.periodStart,
            periodEnd: body.periodEnd,
            aiExecutiveSummary: 'Generating executive narrative and PDF snapshot...',
            metricsSnapshotJson: {},
            publishedToClient: false,
            createdByUserId: ctx.user.id,
          })
          .returning();
        return row;
      }
    );

    if (!inserted) {
      throw new Error('Failed to create draft report record');
    }

    const jobId = await enqueueMonthlyReport({
      reportId: inserted.id,
      projectId: project.id,
      organizationId: project.organizationId,
      userId: ctx.user.id,
      reportType: body.reportType,
      periodStart: body.periodStart,
      periodEnd: body.periodEnd,
      analystNotes: body.analystNotes,
      regenerateNarrative: true,
    });

    return NextResponse.json(
      {
        status: 'queued',
        jobId,
        reportId: inserted.id,
      },
      { status: 202 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
