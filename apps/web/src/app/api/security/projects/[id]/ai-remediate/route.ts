import { and, desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  runSecurityBusinessLogicQa,
  runSecurityCodeTriage,
  runSecurityRemediationCoach,
} from '@seo/ai';
import { withTenantContext } from '@seo/db';
import { securityAuditIssues, securityAuditRuns } from '@seo/db/schema';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { assertSuperAdminProject } from '@/lib/security-server';

export const dynamic = 'force-dynamic';

const RemediateRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('patch'),
    issueId: z.string().uuid(),
  }),
  z.object({
    action: z.literal('triage'),
    runId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('qa_test'),
    scenarioName: z.string().min(3).max(160),
    targetPath: z.string().max(200).optional(),
  }),
]);

/**
 * POST /api/security/projects/[id]/ai-remediate
 * Strictly enforces super-admin RBAC and routes ALL skills through Gemini-only vendor lock.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const body = RemediateRequestSchema.parse(await req.json());

    const ledgerWriter = createWebAiLedgerWriter();
    const budgetChecker = createWebAiBudgetChecker();

    if (body.action === 'patch') {
      const [issue] = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) =>
          tx
            .select()
            .from(securityAuditIssues)
            .where(
              and(
                eq(securityAuditIssues.id, body.issueId),
                eq(securityAuditIssues.projectId, project.id)
              )
            )
            .limit(1)
      );

      if (!issue) {
        throw new AuthError(404, 'Security issue not found');
      }

      const aiResult = await runSecurityRemediationCoach({
        organizationId: ctx.orgId,
        projectId: project.id,
        userId: ctx.user.id,
        contextData: {
          domain: project.normalizedDomain,
          ruleId: issue.ruleId,
          cweId: issue.cweId,
          owaspRef: issue.owaspRef,
          severity: issue.severity,
          urlOrFile: issue.urlOrFile,
          lineNumber: issue.lineNumber,
          title: issue.title,
          description: issue.description,
          evidenceMasked: issue.evidenceMasked,
          recommendation: issue.recommendation,
        },
        ledgerWriter,
        budgetChecker,
      });

      await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) =>
          tx
            .update(securityAuditIssues)
            .set({ aiFixJson: aiResult.output, updatedAt: new Date() })
            .where(eq(securityAuditIssues.id, issue.id))
      );

      return NextResponse.json({
        action: 'patch',
        provider: aiResult.provider,
        modelId: aiResult.modelId,
        output: aiResult.output,
      });
    }

    if (body.action === 'triage') {
      const issues = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          let runId = body.runId;
          if (!runId) {
            const [latest] = await tx
              .select({ id: securityAuditRuns.id })
              .from(securityAuditRuns)
              .where(eq(securityAuditRuns.projectId, project.id))
              .orderBy(desc(securityAuditRuns.createdAt))
              .limit(1);
            runId = latest?.id;
          }
          if (!runId) return [];
          return tx
            .select()
            .from(securityAuditIssues)
            .where(eq(securityAuditIssues.runId, runId))
            .limit(40);
        }
      );

      const aiResult = await runSecurityCodeTriage({
        organizationId: ctx.orgId,
        projectId: project.id,
        userId: ctx.user.id,
        contextData: {
          domain: project.normalizedDomain,
          issues: issues.map((i) => ({
            ruleId: i.ruleId,
            severity: i.severity,
            cweId: i.cweId,
            urlOrFile: i.urlOrFile,
            title: i.title,
            evidenceMasked: i.evidenceMasked,
          })),
        },
        ledgerWriter,
        budgetChecker,
      });

      return NextResponse.json({
        action: 'triage',
        provider: aiResult.provider,
        modelId: aiResult.modelId,
        output: aiResult.output,
      });
    }

    const qaResult = await runSecurityBusinessLogicQa({
      organizationId: ctx.orgId,
      projectId: project.id,
      userId: ctx.user.id,
      contextData: {
        domain: project.normalizedDomain,
        scenarioName: body.scenarioName,
        targetPath: body.targetPath ?? '/',
      },
      ledgerWriter,
      budgetChecker,
    });

    return NextResponse.json({
      action: 'qa_test',
      provider: qaResult.provider,
      modelId: qaResult.modelId,
      output: qaResult.output,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
