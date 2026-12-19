import { notFound } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { clientReports, projects } from '@seo/db/schema';
import {
  PortalReportsClient,
  type PortalPublishedReportItem,
} from '@/components/reports/PortalReportsClient';
import { AuthError, requireSession } from '@/lib/rbac';
import { resolveExistingReportPdfPath } from '@/lib/report-storage';
import { uuidParamSchema } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

function stripInternalMeta(
  snapshot: unknown
): PortalPublishedReportItem['metricsSnapshotJson'] {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return {};
  }
  const copy = { ...(snapshot as Record<string, unknown>) };
  delete copy._internalMeta;
  return copy as PortalPublishedReportItem['metricsSnapshotJson'];
}

export default async function PortalReportsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireSession();

  let data;
  try {
    data = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            name: projects.name,
            domain: projects.domain,
          })
          .from(projects)
          .where(eq(projects.id, parsed.data));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const rows = await tx
          .select({
            id: clientReports.id,
            projectId: clientReports.projectId,
            title: clientReports.title,
            periodStart: clientReports.periodStart,
            periodEnd: clientReports.periodEnd,
            aiExecutiveSummary: clientReports.aiExecutiveSummary,
            metricsSnapshotJson: clientReports.metricsSnapshotJson,
            publishedAt: clientReports.publishedAt,
            pdfStoragePath: clientReports.pdfStoragePath,
          })
          .from(clientReports)
          .where(
            and(
              eq(clientReports.projectId, project.id),
              eq(clientReports.publishedToClient, true)
            )
          )
          .orderBy(desc(clientReports.periodEnd), desc(clientReports.publishedAt));

        const reportsWithPdf = await Promise.all(
          rows.map(async (r) => ({
            id: r.id,
            projectId: r.projectId,
            title: r.title,
            periodStart: String(r.periodStart),
            periodEnd: String(r.periodEnd),
            aiExecutiveSummary: r.aiExecutiveSummary,
            metricsSnapshotJson: stripInternalMeta(r.metricsSnapshotJson),
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            hasPdf: Boolean(await resolveExistingReportPdfPath(r.pdfStoragePath)),
          }))
        );

        return {
          project,
          reports: reportsWithPdf,
        };
      }
    );
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <PortalReportsClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      project={data.project}
      reports={data.reports}
    />
  );
}
