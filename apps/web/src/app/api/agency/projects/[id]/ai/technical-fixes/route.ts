import { NextResponse } from 'next/server';
import { and, desc, eq, ne } from 'drizzle-orm';
import { runTechnicalFixPrioritizer } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import { auditIssues, auditRuns, projects } from '@seo/db/schema';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const payload = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const [latestRun] = await tx
          .select()
          .from(auditRuns)
          .where(
            and(
              eq(auditRuns.projectId, project.id),
              eq(auditRuns.status, 'completed')
            )
          )
          .orderBy(desc(auditRuns.completedAt))
          .limit(1);

        if (!latestRun) {
          return { project, latestRun: null, issues: [] };
        }

        const issues = await tx
          .select({
            ruleId: auditIssues.ruleId,
            category: auditIssues.category,
            severity: auditIssues.severity,
            diffStatus: auditIssues.diffStatus,
            url: auditIssues.url,
            title: auditIssues.title,
            description: auditIssues.description,
            recommendation: auditIssues.recommendation,
          })
          .from(auditIssues)
          .where(
            and(
              eq(auditIssues.auditRunId, latestRun.id),
              ne(auditIssues.diffStatus, 'fixed')
            )
          )
          .limit(50);

        return { project, latestRun, issues };
      }
    );

    if (!payload.latestRun) {
      return NextResponse.json(
        { error: 'Run a completed site audit before generating AI fix priorities' },
        { status: 400 }
      );
    }

    const rawSummary = (payload.latestRun.rawSummaryJson ?? {}) as Record<
      string,
      unknown
    >;

    const result = await runTechnicalFixPrioritizer({
      organizationId: payload.project.organizationId,
      projectId: payload.project.id,
      userId: ctx.user.id,
      contextData: {
        projectDomain: payload.project.normalizedDomain,
        auditSummary: {
          pagesCrawled: payload.latestRun.pagesCrawled,
          healthScore: payload.latestRun.healthScore,
          geoScore: payload.latestRun.geoScore,
          criticalCount: payload.latestRun.criticalCount,
          warningCount: payload.latestRun.warningCount,
          infoCount: payload.latestRun.infoCount,
          newIssuesCount: payload.latestRun.newIssuesCount,
          fixedIssuesCount: payload.latestRun.fixedIssuesCount,
          orphanPagesCount: payload.latestRun.orphanPagesCount,
          skippedRulesCount:
            typeof rawSummary.skippedRulesCount === 'number'
              ? rawSummary.skippedRulesCount
              : 0,
        },
        cwvSnapshot: payload.latestRun.cwvSnapshotJson,
        topIssues: payload.issues,
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker: createWebAiBudgetChecker(),
    });

    return NextResponse.json({
      auditRunId: payload.latestRun.id,
      modelUsed: result.modelId,
      estimatedCostMicroUsd: result.estimatedCostMicroUsd,
      output: result.output,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
