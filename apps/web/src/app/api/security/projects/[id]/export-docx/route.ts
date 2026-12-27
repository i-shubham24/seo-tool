import { NextResponse } from 'next/server';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { buildSecurityPlaybookDocx } from '@/lib/security-docx';
import { loadProjectSecurityWorkspace } from '@/lib/security-server';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const workspace = await loadProjectSecurityWorkspace(ctx, id);

    const buffer = await buildSecurityPlaybookDocx({
      projectName: workspace.project.name,
      domain: workspace.project.normalizedDomain,
      overallScore: workspace.latestRun?.overallScore ?? null,
      grade: workspace.latestRun?.grade ?? null,
      issues: workspace.latestIssues,
      checklistItems: workspace.checklistItems,
      generatedAtIso: new Date().toISOString(),
    });

    const slug = workspace.project.normalizedDomain.replace(/[^a-z0-9.-]/gi, '-');
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${slug}-security-playbook.docx"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
