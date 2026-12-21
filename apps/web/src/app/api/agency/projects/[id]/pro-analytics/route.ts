import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  apiUsageLedger,
  cannibalizationResolutions,
  projects,
  serpFeatureSnapshots,
  vOrgMonthlyApiSpend,
} from '@seo/db/schema';
import {
  BudgetExceededError,
  PAID_COST_ESTIMATES_MICRO_USD,
  searchSerperWithFeatures,
} from '@seo/providers';
import { loadProAnalytics } from '@/lib/pro-analytics';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const patchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('update_conversion_value'),
    avgConversionValueCents: z.number().int().min(0).max(100_000_000),
    currency: z.string().trim().min(3).max(6).toUpperCase().default('USD'),
  }),
  z.object({
    action: z.literal('track_cannibalization_cohort'),
    query: z.string().trim().min(1).max(300),
    primaryUrl: z.string().url(),
    baselineClicks28d: z.number().int().nonnegative(),
    baselineCompetingUrls: z.number().int().min(1),
  }),
]);

const checkSerpFeatureSchema = z.object({
  query: z.string().trim().min(2).max(200),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const data = await loadProAnalytics(ctx, projectId);
    return NextResponse.json(data);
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
    const body = patchSchema.parse(await req.json());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [proj] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!proj) throw new AuthError(404, 'Project not found');

        if (body.action === 'update_conversion_value') {
          await tx
            .update(projects)
            .set({
              avgConversionValueCents: body.avgConversionValueCents,
              currency: body.currency,
              updatedAt: new Date(),
            })
            .where(eq(projects.id, projectId));
          return;
        }

        await tx
          .insert(cannibalizationResolutions)
          .values({
            organizationId: proj.organizationId,
            projectId,
            query: body.query,
            primaryUrl: body.primaryUrl,
            baselineClicks28d: body.baselineClicks28d,
            baselineCompetingUrls: body.baselineCompetingUrls,
            status: 'monitoring',
          })
          .onConflictDoUpdate({
            target: [cannibalizationResolutions.projectId, cannibalizationResolutions.query],
            set: {
              primaryUrl: body.primaryUrl,
              baselineClicks28d: body.baselineClicks28d,
              baselineCompetingUrls: body.baselineCompetingUrls,
              status: 'monitoring',
              resolvedAt: new Date(),
            },
          });
      }
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * Budget-gated agency-only Serper SERP Feature & AI Overview check.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = checkSerpFeatureSchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [proj] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            normalizedDomain: projects.normalizedDomain,
            targetCountry: projects.targetCountry,
            targetLanguage: projects.targetLanguage,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!proj) throw new AuthError(404, 'Project not found');

        const [spend] = await tx
          .select({ remainingMicroUsd: vOrgMonthlyApiSpend.remainingMicroUsd })
          .from(vOrgMonthlyApiSpend)
          .where(eq(vOrgMonthlyApiSpend.organizationId, proj.organizationId));

        const estCost = PAID_COST_ESTIMATES_MICRO_USD.serper_search;
        const remaining = Number(spend?.remainingMicroUsd ?? 0);
        if (remaining < estCost) {
          throw new BudgetExceededError(proj.organizationId, remaining, estCost);
        }
        return proj;
      }
    );

    const res = await searchSerperWithFeatures({
      q: body.query,
      gl: project.targetCountry,
      hl: project.targetLanguage,
      num: 10,
      clientNormalizedDomain: project.normalizedDomain,
    });

    const saved = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .insert(serpFeatureSnapshots)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            query: body.query,
            country: project.targetCountry,
            hasFeaturedSnippet: res.features.hasFeaturedSnippet,
            hasPaa: res.features.hasPaa,
            hasLocalPack: res.features.hasLocalPack,
            hasAiOverview: res.features.hasAiOverview,
            hasSitelinks: res.features.hasSitelinks,
            clientHasSitelinks: res.features.clientHasSitelinks,
            clientCitedInAiOverview: res.features.clientCitedInAiOverview,
            clientOwnsSnippet: res.features.clientOwnsSnippet,
            competitorOwnerDomain: res.features.competitorOwnerDomain,
            paaQuestionsJson: res.features.paaQuestions,
          })
          .returning();

        await tx.insert(apiUsageLedger).values({
          organizationId: project.organizationId,
          projectId: project.id,
          userId: ctx.user.id,
          provider: 'serper',
          endpoint: 'search_serp_features',
          queueMode: 'live',
          estimatedCostMicroUsd: PAID_COST_ESTIMATES_MICRO_USD.serper_search,
          cacheHit: false,
          metadataJson: { query: body.query, country: project.targetCountry },
        });
        return row;
      }
    );

    return NextResponse.json({ snapshot: saved }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
