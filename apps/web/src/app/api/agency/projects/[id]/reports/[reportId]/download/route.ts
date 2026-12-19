import fs from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { clientReports } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import {
  resolveExistingReportPdfPath,
  sanitizeDownloadFilename,
} from '@/lib/report-storage';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; reportId: string }> }
) {
  try {
    const { id, reportId: rawReportId } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const reportId = uuidParamSchema.parse(rawReportId);
    const ctx = await requireAgencyRole(req);

    const report = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select()
          .from(clientReports)
          .where(
            and(
              eq(clientReports.id, reportId),
              eq(clientReports.projectId, projectId)
            )
          );
        return row ?? null;
      }
    );

    if (!report) {
      throw new AuthError(404, 'Report not found');
    }

    const safeFilePath = await resolveExistingReportPdfPath(report.pdfStoragePath);
    if (!safeFilePath) {
      throw new AuthError(404, 'Report PDF is not available yet');
    }

    const pdfBytes = await fs.readFile(safeFilePath);
    const filename = sanitizeDownloadFilename(report.title, report.id);

    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
