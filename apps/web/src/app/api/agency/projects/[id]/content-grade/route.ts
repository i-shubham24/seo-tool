import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AiBudgetExceededError, runContentGraderEeat } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import {
  contentGradeReports,
  projectCompetitors,
  projects,
} from '@seo/db/schema';
import { fetchOnPageSnapshot, searchWikidataEntities } from '@seo/providers';
import { createWebAiBudgetChecker, createWebAiLedgerWriter } from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const contentGradeSchema = z.object({
  targetUrl: z.string().url(),
  targetKeyword: z.string().trim().min(2).max(200),
  competitorUrl: z.string().url().optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const reports = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(contentGradeReports)
          .where(eq(contentGradeReports.projectId, projectId))
          .orderBy(desc(contentGradeReports.createdAt))
          .limit(15)
    );

    return NextResponse.json({ reports });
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
    const body = contentGradeSchema.parse(await req.json());

    const { project, fallbackCompDomain } = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [proj] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            name: projects.name,
            targetLanguage: projects.targetLanguage,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!proj) throw new AuthError(404, 'Project not found');

        const [comp] = await tx
          .select({ normalizedDomain: projectCompetitors.normalizedDomain })
          .from(projectCompetitors)
          .where(eq(projectCompetitors.projectId, projectId))
          .limit(1);

        return {
          project: proj,
          fallbackCompDomain: comp?.normalizedDomain ?? null,
        };
      }
    );

    const budgetChecker = createWebAiBudgetChecker();
    const remaining = await budgetChecker.getRemainingMicroUsd(project.organizationId);
    if (remaining < 5_000) {
      throw new AiBudgetExceededError(project.organizationId, remaining);
    }

    const compUrl =
      body.competitorUrl ??
      (fallbackCompDomain ? `https://${fallbackCompDomain}/` : null);

    const [clientSnap, compSnap, entities] = await Promise.all([
      fetchOnPageSnapshot(body.targetUrl),
      compUrl ? fetchOnPageSnapshot(compUrl) : Promise.resolve(null),
      searchWikidataEntities(body.targetKeyword, {
        language: project.targetLanguage,
        limit: 6,
      }).catch(() => []),
    ]);

    const res = await runContentGraderEeat({
      organizationId: project.organizationId,
      projectId: project.id,
      userId: ctx.user.id,
      contextData: {
        brandName: project.name,
        targetUrl: body.targetUrl,
        targetKeyword: body.targetKeyword,
        clientSnapshot: clientSnap,
        competitorSnapshot: compSnap,
        wikidataEntities: entities,
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker,
    });

    const saved = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .insert(contentGradeReports)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            targetUrl: body.targetUrl,
            targetKeyword: body.targetKeyword,
            overallScore: res.output.overallScore,
            wordCountGap: res.output.wordCountGap,
            missingEntitiesJson: res.output.missingEntities,
            missingH2Json: res.output.missingH2Subtopics,
            eeatChecklistJson: res.output.eeatChecklist,
            aiRecommendationsJson: res.output.prioritizedEdits,
            modelUsed: res.modelId,
            createdByUserId: ctx.user.id,
          })
          .returning();
        return row;
      }
    );

    return NextResponse.json({ report: saved }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
