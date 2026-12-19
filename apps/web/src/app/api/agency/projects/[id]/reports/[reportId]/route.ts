import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  clientReports,
  organizationAlertSettings,
} from '@seo/db/schema';
import { validateHttpTargetUrl } from '@seo/providers';
import { enqueueMonthlyReport } from '@/lib/queues';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const patchReportSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  aiExecutiveSummary: z.string().trim().min(10).max(25000).optional(),
  publishedToClient: z.boolean().optional(),
  regeneratePdf: z.boolean().default(false),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; reportId: string }> }
) {
  try {
    const { id, reportId: rawReportId } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const reportId = uuidParamSchema.parse(rawReportId);
    const ctx = await requireAgencyRole(req);
    const body = patchReportSchema.parse(await req.json());

    const updated = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [existing] = await tx
          .select()
          .from(clientReports)
          .where(
            and(
              eq(clientReports.id, reportId),
              eq(clientReports.projectId, projectId)
            )
          );

        if (!existing) {
          throw new AuthError(404, 'Report not found');
        }

        const nextPublishedAt =
          body.publishedToClient === undefined
            ? existing.publishedAt
            : body.publishedToClient
              ? existing.publishedAt ?? new Date()
              : null;

        const [row] = await tx
          .update(clientReports)
          .set({
            ...(body.title !== undefined ? { title: body.title } : {}),
            ...(body.aiExecutiveSummary !== undefined
              ? { aiExecutiveSummary: body.aiExecutiveSummary }
              : {}),
            ...(body.publishedToClient !== undefined
              ? {
                  publishedToClient: body.publishedToClient,
                  publishedAt: nextPublishedAt,
                }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(clientReports.id, existing.id))
          .returning();

        const [alertSettings] = await tx
          .select()
          .from(organizationAlertSettings)
          .where(eq(organizationAlertSettings.organizationId, existing.organizationId));

        return {
          row,
          justPublished:
            body.publishedToClient === true && !existing.publishedToClient,
          alertSettings: alertSettings ?? null,
        };
      }
    );

    if (!updated?.row) {
      throw new AuthError(404, 'Report not found');
    }

    if (
      updated.justPublished &&
      updated.alertSettings?.notifyOnReportPublish &&
      updated.alertSettings.digestWebhookUrl
    ) {
      try {
        const safeWebhook = await validateHttpTargetUrl(
          updated.alertSettings.digestWebhookUrl,
          { skipDnsLookup: process.env.MOCK_FREE_PROVIDERS === 'true' }
        );
        await fetch(safeWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: 'report_published',
            reportId: updated.row.id,
            projectId: updated.row.projectId,
            title: updated.row.title,
            periodStart: String(updated.row.periodStart),
            periodEnd: String(updated.row.periodEnd),
          }),
          signal: AbortSignal.timeout(4_000),
        });
      } catch {
        // Best-effort digest notification without blocking report publish response
      }
    }

    let pdfJobId: string | null = null;
    if (body.regeneratePdf) {
      pdfJobId = await enqueueMonthlyReport({
        reportId: updated.row.id,
        projectId: updated.row.projectId,
        organizationId: updated.row.organizationId,
        userId: ctx.user.id,
        periodStart: String(updated.row.periodStart),
        periodEnd: String(updated.row.periodEnd),
        regenerateNarrative: false,
      });
    }

    return NextResponse.json({ report: updated.row, pdfJobId });
  } catch (err) {
    return handleApiError(err);
  }
}
