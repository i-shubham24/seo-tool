import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { AiBudgetExceededError, runCtrTitleMetaOptimizer } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import { fetchOnPageSnapshot } from '@seo/providers';
import { createWebAiBudgetChecker, createWebAiLedgerWriter } from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const ctrOptimizeSchema = z.object({
  targetUrl: z.string().url(),
  targetQuery: z.string().trim().min(2).max(200),
  impressions: z.number().nonnegative().optional(),
  ctrPct: z.number().nonnegative().optional(),
  avgPosition: z.number().nonnegative().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = ctrOptimizeSchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            name: projects.name,
            normalizedDomain: projects.normalizedDomain,
            targetCountry: projects.targetCountry,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );
    if (!project) throw new AuthError(404, 'Project not found');

    const budgetChecker = createWebAiBudgetChecker();
    const remaining = await budgetChecker.getRemainingMicroUsd(project.organizationId);
    if (remaining < 2_000) {
      throw new AiBudgetExceededError(project.organizationId, remaining);
    }

    const liveSnap = await fetchOnPageSnapshot(body.targetUrl);

    const res = await runCtrTitleMetaOptimizer({
      organizationId: project.organizationId,
      projectId: project.id,
      userId: ctx.user.id,
      contextData: {
        brandName: project.name,
        domain: project.normalizedDomain,
        country: project.targetCountry,
        url: body.targetUrl,
        targetQuery: body.targetQuery,
        impressions28d: body.impressions ?? null,
        currentCtrPct: body.ctrPct ?? null,
        avgPosition: body.avgPosition ?? null,
        currentTitle: liveSnap.title,
        currentMetaDescription: liveSnap.metaDescription,
        h1Texts: liveSnap.h1Texts.slice(0, 3),
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker,
    });

    return NextResponse.json({
      currentTitle: liveSnap.title,
      currentMetaDescription: liveSnap.metaDescription,
      modelUsed: res.modelId,
      result: res.output,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
