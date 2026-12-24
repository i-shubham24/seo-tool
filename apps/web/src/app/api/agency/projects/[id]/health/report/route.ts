import { NextResponse } from 'next/server';
import { z } from 'zod';
import { buildAuditReportDocx, buildAuditReportHtml, InternalToolLeakError } from '@seo/providers';
import { loadClientAuditReport } from '@/lib/audit-report';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const querySchema = z.object({ format: z.enum(['docx', 'html']).default('docx') });

/**
 * GET — white-labelled audit export of the latest completed audit, for agency staff
 * (the portal version only exports the published audit). $0: stored data only.
 */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const { format } = querySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
    const ctx = await requireAgencyRole(req);
    const report = await loadClientAuditReport(ctx, projectId);
    if (!report) return NextResponse.json({ error: 'No completed audit yet' }, { status: 404 });

    const day = report.crawlDate.slice(0, 10);
    const base = `${report.projectName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')}-SEO-Audit-${day}`;
    if (format === 'html') {
      return new NextResponse(buildAuditReportHtml(report), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    const buf = await buildAuditReportDocx(report);
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${base}.docx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    if (err instanceof InternalToolLeakError) {
      return NextResponse.json({ error: 'Export blocked by the confidentiality check.' }, { status: 500 });
    }
    return handleApiError(err);
  }
}
