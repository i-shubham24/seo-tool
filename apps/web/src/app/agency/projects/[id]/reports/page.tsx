import { notFound } from 'next/navigation';
import { desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { clientReports, projects } from '@seo/db/schema';
import {
  AgencyReportsClient,
  type AgencyReportRow,
} from '@/components/reports/AgencyReportsClient';
import { AuthError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

export default async function AgencyReportsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireAgencyRole();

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
          .select()
          .from(clientReports)
          .where(eq(clientReports.projectId, project.id))
          .orderBy(desc(clientReports.periodEnd), desc(clientReports.createdAt));

        return {
          project,
          reports: rows.map((r) => ({
            id: r.id,
            projectId: r.projectId,
            title: r.title,
            periodStart: String(r.periodStart),
            periodEnd: String(r.periodEnd),
            aiExecutiveSummary: r.aiExecutiveSummary,
            metricsSnapshotJson: (r.metricsSnapshotJson ??
              {}) as AgencyReportRow['metricsSnapshotJson'],
            pdfStoragePath: r.pdfStoragePath,
            publishedToClient: r.publishedToClient,
            publishedAt: r.publishedAt ? r.publishedAt.toISOString() : null,
            createdAt: r.createdAt.toISOString(),
          })),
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
    <AgencyReportsClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      project={data.project}
      initialReports={data.reports}
    />
  );
}
