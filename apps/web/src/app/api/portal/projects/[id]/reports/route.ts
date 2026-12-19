import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { clientReports, projects } from '@seo/db/schema';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

function stripInternalMeta(snapshot: unknown): Record<string, unknown> {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return {};
  }
  const copy = { ...(snapshot as Record<string, unknown>) };
  delete copy._internalMeta;
  return copy;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { run } = await getTenantDb(req);

    const data = await run(async (tx) => {
      const [project] = await tx
        .select({
          id: projects.id,
          name: projects.name,
          domain: projects.domain,
        })
        .from(projects)
        .where(eq(projects.id, projectId));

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
          publishedToClient: clientReports.publishedToClient,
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

      return {
        project,
        reports: rows.map((r) => ({
          id: r.id,
          projectId: r.projectId,
          title: r.title,
          periodStart: r.periodStart,
          periodEnd: r.periodEnd,
          aiExecutiveSummary: r.aiExecutiveSummary,
          metricsSnapshotJson: stripInternalMeta(r.metricsSnapshotJson),
          publishedAt: r.publishedAt,
          hasPdf: Boolean(r.pdfStoragePath),
        })),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
