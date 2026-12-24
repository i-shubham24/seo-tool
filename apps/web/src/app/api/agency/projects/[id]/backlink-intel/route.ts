import { NextResponse } from 'next/server';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getAdminDb, withTenantContext } from '@seo/db';
import { projectCompetitors, projects } from '@seo/db/schema';
import type { IntelRequest } from '@seo/providers';
import { AuthError, BadRequestError, handleApiError, requireAgencyRole, type SessionContext } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { MAX_LINK_GAP_COMPETITORS, PROFILE_KINDS, loadBacklinkIntel } from '@/lib/backlink-intel';
import { runIntelBatch } from '@/lib/intel-refresh';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  action: z.enum(['profile', 'compare', 'opportunities']),
  forceRefresh: z.boolean().default(false),
});

async function loadProject(ctx: SessionContext, projectId: string) {
  return withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
    const [project] = await tx
      .select({ id: projects.id, normalizedDomain: projects.normalizedDomain })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!project) throw new AuthError(404, 'Project not found');
    const competitors = await tx
      .select({ domain: projectCompetitors.normalizedDomain })
      .from(projectCompetitors)
      .where(and(eq(projectCompetitors.projectId, projectId), eq(projectCompetitors.isActive, true)))
      .orderBy(asc(projectCompetitors.normalizedDomain));
    return { client: project.normalizedDomain, competitors: competitors.map((c) => c.domain) };
  });
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    const p = await loadProject(ctx, projectId);
    return NextResponse.json(await loadBacklinkIntel({ clientDomain: p.client, competitors: p.competitors }));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    const body = bodySchema.parse(await req.json());
    const p = await loadProject(ctx, projectId);

    let requests: IntelRequest[];
    if (body.action === 'profile') {
      requests = PROFILE_KINDS.map((kind) => ({ kind, domain: p.client }) as IntelRequest);
    } else {
      if (p.competitors.length === 0) throw new BadRequestError('Add competitors on the Competitors page first.');
      requests =
        body.action === 'compare'
          ? p.competitors.map((d) => ({ kind: 'bl_summary', domain: d }) as IntelRequest)
          : p.competitors
              .slice(0, MAX_LINK_GAP_COMPETITORS)
              .map((c) => ({ kind: 'bl_gap', client: p.client, competitor: c }) as IntelRequest);
    }

    const outcome = await runIntelBatch(
      {
        db: getAdminDb(),
        organizationId: ctx.orgId,
        projectId,
        userId: ctx.user.id,
        callerRole: ctx.role,
        forceRefresh: body.forceRefresh,
        country: 'XX',
        language: '-',
      },
      requests
    );

    return NextResponse.json({
      outcome,
      view: await loadBacklinkIntel({ clientDomain: p.client, competitors: p.competitors }),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
