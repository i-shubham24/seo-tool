import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getTenantDb, handleApiError } from '@/lib/rbac';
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

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { ctx } = await getTenantDb(req);

    const url = new URL(req.url);
    const rawParams = {
      auditRunId: url.searchParams.get('auditRunId') ?? undefined,
      severity: url.searchParams.get('severity') ?? undefined,
      category: url.searchParams.get('category') ?? undefined,
      diffStatus: url.searchParams.get('diffStatus') ?? undefined,
      q: url.searchParams.get('q') ?? undefined,
      page: url.searchParams.get('page') ?? undefined,
      pageSize: url.searchParams.get('pageSize') ?? undefined,
    };

    const filters = issuesQuerySchema.parse(rawParams);
    const data = await loadSiteHealthIssues(ctx, projectId, filters);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
