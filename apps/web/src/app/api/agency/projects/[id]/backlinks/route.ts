import { NextResponse } from 'next/server';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { runBrokenLinkOutreach } from '@seo/ai';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  backlinkOutreachProspects,
  bingBacklinkSnapshots,
  globalDomainCache,
  gscDailyMetrics,
  projectCompetitors,
  projects,
} from '@seo/db/schema';
import {
  domainHash,
  lookupFreeBacklinkProfile,
  normalizeDomain,
  scanCompetitorBrokenLinks,
} from '@seo/providers';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const backlinksPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('free_domain_audit'),
    targetDomain: z.string().trim().min(3).max(255).optional(),
    forceRefresh: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('scan_broken_links'),
    competitorDomain: z.string().trim().min(3).max(255),
    maxPages: z.number().int().min(1).max(8).default(5),
    forceRefresh: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('generate_outreach'),
    competitorDomain: z.string().trim().min(3).max(255),
    brokenLinks: z
      .array(
        z.object({
          sourceUrl: z.string().url(),
          brokenUrl: z.string().url(),
          anchorText: z.string().default(''),
          httpStatus: z.number().int().min(0),
        })
      )
      .min(1)
      .max(15),
  }),
]);

const backlinksPatchSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['new', 'pitched', 'won', 'dismissed']),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const state = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select()
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const competitors = await tx
          .select()
          .from(projectCompetitors)
          .where(
            and(
              eq(projectCompetitors.projectId, projectId),
              eq(projectCompetitors.isActive, true)
            )
          )
          .orderBy(asc(projectCompetitors.normalizedDomain));

        const prospects = await tx
          .select()
          .from(backlinkOutreachProspects)
          .where(eq(backlinkOutreachProspects.projectId, projectId))
          .orderBy(desc(backlinkOutreachProspects.createdAt))
          .limit(60);

        const [latestBing] = await tx
          .select()
          .from(bingBacklinkSnapshots)
          .where(eq(bingBacklinkSnapshots.projectId, projectId))
          .orderBy(desc(bingBacklinkSnapshots.snapshotDate))
          .limit(1);

        return { project, competitors, prospects, latestBing: latestBing ?? null };
      }
    );

    const adminDb = getAdminDb();
    const domainList = [
      state.project.normalizedDomain,
      ...state.competitors.map((c) => c.normalizedDomain),
    ];
    const hashes = domainList.map((d) =>
      domainHash(d, state.project.targetCountry)
    );
    const cachedAuthority =
      hashes.length > 0
        ? await adminDb
            .select()
            .from(globalDomainCache)
            .where(inArray(globalDomainCache.domainHash, hashes))
        : [];

    return NextResponse.json({
      project: state.project,
      competitors: state.competitors,
      prospects: state.prospects,
      latestBing: state.latestBing,
      authoritySnapshots: cachedAuthority,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = backlinksPostSchema.parse(await req.json());

    const tenantState = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select()
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const gscPages = await tx
          .selectDistinct({ page: gscDailyMetrics.page })
          .from(gscDailyMetrics)
          .where(eq(gscDailyMetrics.projectId, projectId))
          .limit(30);

        return {
          project,
          existingPages: gscPages.map((p) => p.page),
        };
      }
    );

    const baseCtx = {
      db: getAdminDb(),
      organizationId: tenantState.project.organizationId,
      projectId: tenantState.project.id,
      userId: ctx.user.id,
      callerRole: ctx.role,
    };

    if (body.action === 'free_domain_audit') {
      const target = body.targetDomain
        ? normalizeDomain(body.targetDomain)
        : tenantState.project.normalizedDomain;
      const res = await lookupFreeBacklinkProfile({
        ...baseCtx,
        domain: target,
        country: tenantState.project.targetCountry,
        forceRefresh: body.forceRefresh,
      });
      return NextResponse.json(res);
    }

    if (body.action === 'scan_broken_links') {
      const res = await scanCompetitorBrokenLinks({
        ...baseCtx,
        clientDomain: tenantState.project.normalizedDomain,
        competitorDomain: normalizeDomain(body.competitorDomain),
        country: tenantState.project.targetCountry,
        language: tenantState.project.targetLanguage,
        maxPages: body.maxPages,
        forceRefresh: body.forceRefresh,
      });
      return NextResponse.json(res);
    }

    // action === 'generate_outreach'
    const competitorNorm = normalizeDomain(body.competitorDomain);
    const aiRes = await runBrokenLinkOutreach({
      organizationId: tenantState.project.organizationId,
      projectId: tenantState.project.id,
      userId: ctx.user.id,
      contextData: {
        clientDomain: tenantState.project.normalizedDomain,
        competitorDomain: competitorNorm,
        existingPages: tenantState.existingPages,
        brokenLinks: body.brokenLinks,
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker: createWebAiBudgetChecker(),
    });

    const saved = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const rows = [];
        for (const item of aiRes.output.prospects) {
          const [row] = await tx
            .insert(backlinkOutreachProspects)
            .values({
              organizationId: tenantState.project.organizationId,
              projectId: tenantState.project.id,
              competitorDomain: competitorNorm,
              sourceUrl: item.sourceUrl,
              brokenUrl: item.brokenUrl,
              anchorText: item.anchorText,
              httpStatus: item.httpStatus,
              recommendedReplacementUrl: item.recommendedReplacementUrl,
              outreachSubject: item.subject,
              outreachPitch: item.pitchEmail,
              status: 'new',
              createdByUserId: ctx.user.id,
            })
            .onConflictDoUpdate({
              target: [
                backlinkOutreachProspects.projectId,
                backlinkOutreachProspects.sourceUrl,
                backlinkOutreachProspects.brokenUrl,
              ],
              set: {
                recommendedReplacementUrl: sql`excluded.recommended_replacement_url`,
                outreachSubject: sql`excluded.outreach_subject`,
                outreachPitch: sql`excluded.outreach_pitch`,
                updatedAt: new Date(),
              },
            })
            .returning();
          if (row) rows.push(row);
        }
        return rows;
      }
    );

    return NextResponse.json(
      {
        strategyNotes: aiRes.output.strategyNotes,
        modelUsed: aiRes.modelId,
        estimatedCostMicroUsd: aiRes.estimatedCostMicroUsd,
        prospects: saved,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = backlinksPatchSchema.parse(await req.json());

    const [updated] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .update(backlinkOutreachProspects)
          .set({ status: body.status, updatedAt: new Date() })
          .where(
            and(
              eq(backlinkOutreachProspects.id, body.id),
              eq(backlinkOutreachProspects.projectId, projectId)
            )
          )
          .returning()
    );

    if (!updated) {
      throw new AuthError(404, 'Backlink prospect not found');
    }

    return NextResponse.json({ prospect: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
