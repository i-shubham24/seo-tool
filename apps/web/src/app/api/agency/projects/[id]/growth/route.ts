import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  runInternalLinkOptimizer,
  runProgrammaticSeoBlueprint,
  runSchemaJsonLdArchitect,
  runSeoDecayRefresh,
  runSeoLocalInternational,
  runSeoStageStrategist,
} from '@seo/ai';
import { checkSeoSafetyGuards } from '@seo/providers';
import { withTenantContext } from '@seo/db';
import {
  growthPlaybookArtifacts,
  gscDailyMetrics,
  projects,
  vGscKeywordCannibalization,
} from '@seo/db/schema';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const growthPostSchema = z.object({
  artifactType: z.enum([
    'schema_jsonld',
    'internal_links',
    'programmatic_seo',
    'decay_refresh',
    'stage_strategist',
    'local_international',
  ]),
  targetTopic: z.string().trim().min(2).max(200),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const artifacts = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        return tx
          .select()
          .from(growthPlaybookArtifacts)
          .where(eq(growthPlaybookArtifacts.projectId, projectId))
          .orderBy(desc(growthPlaybookArtifacts.createdAt))
          .limit(30);
      }
    );

    return NextResponse.json({ artifacts });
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
    const body = growthPostSchema.parse(await req.json());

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
          .limit(25);

        const cannibRows = await tx
          .select()
          .from(vGscKeywordCannibalization)
          .where(eq(vGscKeywordCannibalization.projectId, projectId))
          .limit(10);

        return {
          project,
          topPages: gscPages.map((p) => p.page),
          cannibalization: cannibRows.map((c) => c.query),
        };
      }
    );

    const commonArgs = {
      organizationId: tenantState.project.organizationId,
      projectId: tenantState.project.id,
      userId: ctx.user.id,
      contextData: {
        domain: tenantState.project.normalizedDomain,
        brandName: tenantState.project.name,
        targetTopic: body.targetTopic,
        topPages: tenantState.topPages,
        cannibalizedQueries: tenantState.cannibalization,
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker: createWebAiBudgetChecker(),
    };

    const aiRes =
      body.artifactType === 'schema_jsonld'
        ? await runSchemaJsonLdArchitect(commonArgs)
        : body.artifactType === 'internal_links'
          ? await runInternalLinkOptimizer(commonArgs)
          : body.artifactType === 'programmatic_seo'
            ? await runProgrammaticSeoBlueprint(commonArgs)
            : body.artifactType === 'decay_refresh'
              ? await runSeoDecayRefresh(commonArgs)
              : body.artifactType === 'stage_strategist'
                ? await runSeoStageStrategist(commonArgs)
                : await runSeoLocalInternational(commonArgs);

    const seoGuard = checkSeoSafetyGuards([
      {
        path: `${body.artifactType}.json`,
        content: JSON.stringify(aiRes.output),
      },
    ]);

    const [saved] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .insert(growthPlaybookArtifacts)
          .values({
            organizationId: tenantState.project.organizationId,
            projectId: tenantState.project.id,
            artifactType: body.artifactType,
            targetTopic: body.targetTopic,
            outputJson: aiRes.output as unknown as Record<string, unknown>,
            modelUsed: aiRes.modelId,
            createdByUserId: ctx.user.id,
          })
          .returning()
    );

    return NextResponse.json(
      {
        artifact: saved,
        seoGuard,
        modelUsed: aiRes.modelId,
        estimatedCostMicroUsd: aiRes.estimatedCostMicroUsd,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
