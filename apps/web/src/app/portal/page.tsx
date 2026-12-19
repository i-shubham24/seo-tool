import { and, asc, desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { clientReports, projects } from '@seo/db/schema';
import { resolveExistingReportPdfPath } from '@/lib/report-storage';
import { requireSession } from '@/lib/rbac';
import { PortalDashboardClient } from '@/components/portal/PortalDashboardClient';

export const dynamic = 'force-dynamic';

export default async function PortalPage() {
  const ctx = await requireSession();

  const data = await withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      // Strictly scope portal preview/view to active org and published reports only
      const visibleProjects = await tx
        .select({
          id: projects.id,
          name: projects.name,
          domain: projects.domain,
          normalizedDomain: projects.normalizedDomain,
          targetCountry: projects.targetCountry,
          targetLanguage: projects.targetLanguage,
        })
        .from(projects)
        .where(eq(projects.organizationId, ctx.orgId))
        .orderBy(asc(projects.name));

      const visibleReports = await tx
        .select({
          id: clientReports.id,
          projectId: clientReports.projectId,
          title: clientReports.title,
          periodStart: clientReports.periodStart,
          periodEnd: clientReports.periodEnd,
          aiExecutiveSummary: clientReports.aiExecutiveSummary,
          pdfStoragePath: clientReports.pdfStoragePath,
        })
        .from(clientReports)
        .where(
          and(
            eq(clientReports.organizationId, ctx.orgId),
            eq(clientReports.publishedToClient, true)
          )
        )
        .orderBy(desc(clientReports.periodEnd));

      const reportsWithPdfFlag = await Promise.all(
        visibleReports.map(async (r) => ({
          id: r.id,
          projectId: r.projectId,
          title: r.title,
          periodStart: String(r.periodStart),
          periodEnd: String(r.periodEnd),
          aiExecutiveSummary: r.aiExecutiveSummary,
          hasPdf: Boolean(await resolveExistingReportPdfPath(r.pdfStoragePath)),
        }))
      );

      return { visibleProjects, visibleReports: reportsWithPdfFlag };
    }
  );

  return (
    <PortalDashboardClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      projects={data.visibleProjects}
      reports={data.visibleReports}
    />
  );
}
