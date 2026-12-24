import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadSiteHealthIssues } from '@/lib/site-health';

const issuesQuerySchema = z.object({
  auditRunId: z.string().uuid().optional(),
  severity: z.enum(['critical', 'warning', 'info']).optional(),
  category: z.string().min(1).max(80).optional(),
  diffStatus: z.enum(['new', 'persisting', 'fixed']).optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** GET — live, filterable audit issues for agency screens (any completed run of the project). */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    const sp = new URL(req.url).searchParams;
    const filters = issuesQuerySchema.parse({
      auditRunId: sp.get('auditRunId') ?? undefined,
      severity: sp.get('severity') ?? undefined,
      category: sp.get('category') ?? undefined,
      diffStatus: sp.get('diffStatus') ?? undefined,
      q: sp.get('q') ?? undefined,
      page: sp.get('page') ?? undefined,
      pageSize: sp.get('pageSize') ?? undefined,
    });
    return NextResponse.json(await loadSiteHealthIssues(ctx, projectId, filters));
  } catch (err) {
    return handleApiError(err);
  }
}
