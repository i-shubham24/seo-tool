import { NextResponse } from 'next/server';
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  globalCompetitorGapCache,
  projectCompetitors,
  projects,
  trackedKeywords,
  vOrgMonthlyApiSpend,
} from '@seo/db/schema';
import {
  PAID_COST_ESTIMATES_MICRO_USD,
  competitorGapHash,
  lookupBacklinksSummary,
  lookupCompetitorGap,
  lookupKeywordMetrics,
  lookupRankedKeywords,
  normalizeDomain,
} from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadInsights, saveInsight } from '@/lib/saved-insights';

const competitorGapRequestSchema = z.object({
  mode: z.enum([
    'keyword_intersection',
    'backlink_intersection',
    'ranked_keywords',
    'keyword_suggestions',
    'backlinks_summary',
  ]),
  competitorDomain: z.string().min(3).max(255).optional(),
  seedKeyword: z.string().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(100).default(100),
  forceRefresh: z.boolean().default(false),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    // ?saved=1 → the last paid lookups, so a refresh shows them again (docs/17).
    if (new URL(req.url).searchParams.get('saved')) {
      const saved = await loadInsights(ctx, projectId, 'competitor_lookup', 30);
      return NextResponse.json({ saved });
    }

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

        const keywords = await tx
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.projectId, projectId))
          .orderBy(desc(trackedKeywords.createdAt));

        const [spend] = await tx
          .select()
          .from(vOrgMonthlyApiSpend)
          .where(eq(vOrgMonthlyApiSpend.organizationId, ctx.orgId));

        return { project, competitors, keywords, spend };
      }
    );

    // Check which competitor gaps are currently warm in Zone B cache ($0)
    const adminDb = getAdminDb();
    const cachedStatuses: Record<
      string,
      { keywordGapCached: boolean; backlinkGapCached: boolean }
    > = {};

    for (const comp of state.competitors) {
      const kwHash = competitorGapHash(
        'keyword_intersection',
        state.project.normalizedDomain,
        comp.normalizedDomain,
        state.project.targetCountry,
        state.project.targetLanguage,
        100
      );
      const blHash = competitorGapHash(
        'backlink_intersection',
        state.project.normalizedDomain,
        comp.normalizedDomain,
        state.project.targetCountry,
        state.project.targetLanguage,
        100
      );

      const [kwHit] = await adminDb
        .select({ gapHash: globalCompetitorGapCache.gapHash })
        .from(globalCompetitorGapCache)
        .where(
          and(
            eq(globalCompetitorGapCache.gapHash, kwHash),
            gt(globalCompetitorGapCache.expiresAt, new Date())
          )
        );
      const [blHit] = await adminDb
        .select({ gapHash: globalCompetitorGapCache.gapHash })
        .from(globalCompetitorGapCache)
        .where(
          and(
            eq(globalCompetitorGapCache.gapHash, blHash),
            gt(globalCompetitorGapCache.expiresAt, new Date())
          )
        );

      cachedStatuses[comp.normalizedDomain] = {
        keywordGapCached: Boolean(kwHit),
        backlinkGapCached: Boolean(blHit),
      };
    }

    return NextResponse.json({
      project: state.project,
      competitors: state.competitors,
      keywords: state.keywords,
      cachedStatuses,
      budget: state.spend ?? {
        budgetMicroUsd: ctx.organization.monthlyApiBudgetCents * 10_000,
        spentMicroUsd: 0,
        remainingMicroUsd: ctx.organization.monthlyApiBudgetCents * 10_000,
      },
      dataForSeoEnv: process.env.DATAFORSEO_ENV ?? 'sandbox',
      estimatedCostsMicroUsd: PAID_COST_ESTIMATES_MICRO_USD,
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
    const body = competitorGapRequestSchema.parse(await req.json());
    const remember = async <T,>(res: T): Promise<T> => {
      await saveInsight(
        ctx,
        projectId,
        'competitor_lookup',
        savedLookupKey(body),
        { mode: body.mode, competitorDomain: body.competitorDomain ?? null, seedKeyword: body.seedKeyword ?? null },
        res
      );
      return res;
    };

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select()
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    const baseCtx = {
      db: getAdminDb(),
      organizationId: project.organizationId,
      projectId: project.id,
      userId: ctx.user.id,
      callerRole: ctx.role,
      forceRefresh: body.forceRefresh,
    };

    if (
      body.mode === 'keyword_intersection' ||
      body.mode === 'backlink_intersection'
    ) {
      if (!body.competitorDomain) {
        return NextResponse.json(
          { error: 'competitorDomain is required for intersection lookups' },
          { status: 400 }
        );
      }
      const res = await lookupCompetitorGap({
        ...baseCtx,
        gapType: body.mode,
        domainA: project.normalizedDomain,
        domainB: normalizeDomain(body.competitorDomain),
        country: project.targetCountry,
        language: project.targetLanguage,
        limit: body.limit,
      });
      return NextResponse.json(await remember(res));
    }

    if (body.mode === 'ranked_keywords') {
      const target = body.competitorDomain
        ? normalizeDomain(body.competitorDomain)
        : project.normalizedDomain;
      const res = await lookupRankedKeywords({
        ...baseCtx,
        domain: target,
        country: project.targetCountry,
        language: project.targetLanguage,
        limit: body.limit,
      });
      return NextResponse.json(await remember(res));
    }

    if (body.mode === 'keyword_suggestions') {
      if (!body.seedKeyword) {
        return NextResponse.json(
          { error: 'seedKeyword is required for keyword_suggestions' },
          { status: 400 }
        );
      }
      const res = await lookupKeywordMetrics({
        ...baseCtx,
        keyword: body.seedKeyword,
        country: project.targetCountry,
        language: project.targetLanguage,
        limit: body.limit,
      });
      return NextResponse.json(await remember(res));
    }

    // backlinks_summary
    const target = body.competitorDomain
      ? normalizeDomain(body.competitorDomain)
      : project.normalizedDomain;
    const res = await lookupBacklinksSummary({
      ...baseCtx,
      domain: target,
      country: project.targetCountry,
    });
    return NextResponse.json(await remember(res));
  } catch (err) {
    return handleApiError(err);
  }
}

/** One saved row per lookup type + competitor (or seed keyword). */
function savedLookupKey(body: z.infer<typeof competitorGapRequestSchema>): string {
  return [
    body.mode,
    body.competitorDomain ? normalizeDomain(body.competitorDomain) : '',
    body.seedKeyword?.trim().toLowerCase() ?? '',
  ].join('|');
}
