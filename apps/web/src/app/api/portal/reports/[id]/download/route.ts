import fs from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { clientReports } from '@seo/db/schema';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import {
  resolveExistingReportPdfPath,
  sanitizeDownloadFilename,
} from '@/lib/report-storage';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const reportId = uuidParamSchema.parse(id);
    const { run } = await getTenantDb(req);

    const report = await run(async (tx) => {
      const [row] = await tx
        .select()
        .from(clientReports)
        .where(eq(clientReports.id, reportId));
      return row ?? null;
    });

    // Enforce published-only rule both via RLS and explicit server check
    if (!report || report.publishedToClient !== true) {
      throw new AuthError(404, 'Report not found');
    }

    const safeFilePath = await resolveExistingReportPdfPath(report.pdfStoragePath);
    if (!safeFilePath) {
      throw new AuthError(404, 'Report PDF not found');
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
