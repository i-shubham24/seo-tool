import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminDb } from '@seo/db';
import { normalizeDomain, type IntelRequest } from '@seo/providers';
import { BadRequestError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { MAX_GAP_COMPETITORS, loadCompetitorIntel } from '@/lib/competitor-intel';
import { runIntelBatch } from '@/lib/intel-refresh';

export const dynamic = 'force-dynamic';

const domainSchema = z.string().trim().min(3).max(253);

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('discover'), forceRefresh: z.boolean().default(false) }),
  z.object({ action: z.literal('overview'), forceRefresh: z.boolean().default(false) }),
  z.object({
    action: z.literal('gap'),
    competitors: z.array(domainSchema).min(1).max(MAX_GAP_COMPETITORS).optional(),
    forceRefresh: z.boolean().default(false),
  }),
  z.object({ action: z.literal('top_pages'), domain: domainSchema, forceRefresh: z.boolean().default(false) }),
  z.object({ action: z.literal('history'), domain: domainSchema, forceRefresh: z.boolean().default(false) }),
]);

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    return NextResponse.json(await loadCompetitorIntel(ctx, projectId));
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const projectId = uuidParamSchema.parse((await context.params).id);
    const ctx = await requireAgencyRole(req);
    const body = bodySchema.parse(await req.json());

    // Loads the project through RLS (404 if not visible) and gives the allowed domains.
    const view = await loadCompetitorIntel(ctx, projectId);
    const client = view.project.normalizedDomain;
    const competitorDomains = view.competitors.map((c) => c.domain);
    const allowed = new Set([client, ...competitorDomains]);

    let requests: IntelRequest[] = [];
    switch (body.action) {
      case 'discover':
        requests = [{ kind: 'labs_competitors', domain: client }];
        break;
      case 'overview':
        requests = [client, ...competitorDomains].map((d) => ({ kind: 'labs_overview', domain: d }));
        break;
      case 'gap': {
        const chosen = (body.competitors ?? competitorDomains.slice(0, MAX_GAP_COMPETITORS)).map((d) => normalizeDomain(d));
        if (chosen.length === 0) throw new BadRequestError('Add a competitor first.');
        for (const c of chosen) {
          if (!competitorDomains.includes(c)) throw new BadRequestError(`${c} is not one of this project's competitors.`);
          requests.push({ kind: 'labs_kw_shared', client, competitor: c }, { kind: 'labs_kw_missing', client, competitor: c });
        }
        break;
      }
      case 'top_pages':
      case 'history': {
        const domain = normalizeDomain(body.domain);
        if (!allowed.has(domain)) throw new BadRequestError('Pick this project or one of its competitors.');
        requests = [{ kind: body.action === 'top_pages' ? 'labs_top_pages' : 'labs_history', domain }];
        break;
      }
    }

    const outcome = await runIntelBatch(
      {
        db: getAdminDb(),
        organizationId: ctx.orgId,
        projectId,
        userId: ctx.user.id,
        callerRole: ctx.role,
        forceRefresh: body.forceRefresh,
        country: view.project.targetCountry,
        language: view.project.targetLanguage,
      },
      requests
    );

    return NextResponse.json({ outcome, view: await loadCompetitorIntel(ctx, projectId) });
  } catch (err) {
    return handleApiError(err);
  }
}
