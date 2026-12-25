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
import { aiJobStatusResponse, startAiJob } from '@/lib/ai-jobs';
import { latestSavedInsightResponse, saveInsight } from '@/lib/saved-insights';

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
        {
          error:
            'Run a completed site audit before generating AI fix priorities',
        },
        { status: 400 }
      );
    }

    const latestRun = payload.latestRun;
    const rawSummary = (latestRun.rawSummaryJson ?? {}) as Record<
      string,
      unknown
    >;

    const jobId = startAiJob(
      ctx.orgId,
      `technical-fixes:${payload.project.id}`,
      async () => {
        const result = await runTechnicalFixPrioritizer({
          organizationId: payload.project.organizationId,
          projectId: payload.project.id,
          userId: ctx.user.id,
          contextData: {
            projectDomain: payload.project.normalizedDomain,
            auditSummary: {
              pagesCrawled: latestRun.pagesCrawled,
              healthScore: latestRun.healthScore,
              geoScore: latestRun.geoScore,
              criticalCount: latestRun.criticalCount,
              warningCount: latestRun.warningCount,
              infoCount: latestRun.infoCount,
              newIssuesCount: latestRun.newIssuesCount,
              fixedIssuesCount: latestRun.fixedIssuesCount,
              orphanPagesCount: latestRun.orphanPagesCount,
              skippedRulesCount:
                typeof rawSummary.skippedRulesCount === 'number'
                  ? rawSummary.skippedRulesCount
                  : 0,
            },
            cwvSnapshot: latestRun.cwvSnapshotJson,
            topIssues: payload.issues,
          },
          ledgerWriter: createWebAiLedgerWriter(),
          budgetChecker: createWebAiBudgetChecker(),
        });

        const out = {
          auditRunId: latestRun.id,
          modelUsed: result.modelId,
          estimatedCostMicroUsd: result.estimatedCostMicroUsd,
          output: result.output,
        };
        // Keep the paid result so a page refresh shows it again (docs/17).
        await saveInsight(ctx, projectId, 'ai_technical_fixes', '', { auditRunId: latestRun.id }, out);
        return out;
      }
    );

    return NextResponse.json({ jobId }, { status: 202 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Polls a running AI task started by POST (keeps slow Gemini calls clear of Cloudflare's 100s limit). */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  // With ?job=… this polls a running task; without it, it returns the last saved result.
  if (!new URL(req.url).searchParams.get('job')) {
    const { id } = await context.params;
    return latestSavedInsightResponse(req, id, 'ai_technical_fixes');
  }
  return aiJobStatusResponse(req);
}
