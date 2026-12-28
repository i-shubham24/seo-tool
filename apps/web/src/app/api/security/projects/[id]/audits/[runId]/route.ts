import { and, desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { runSecurityFpCritic, resolveGeminiApiKeys } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import {
  securityAuditIssues,
  securityAuditRuns,
  securityRuleFeedback,
} from '@seo/db/schema';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { assertSuperAdminProject } from '@/lib/security-server';

export const dynamic = 'force-dynamic';

const UpdateIssueSchema = z.object({
  issueId: z.string().uuid(),
  status: z.enum(['open', 'accepted_risk', 'false_positive', 'fixed']),
  feedbackReason: z.string().max(400).optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string; runId: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id, runId } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);

    const result = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [run] = await tx
          .select()
          .from(securityAuditRuns)
          .where(
            and(
              eq(securityAuditRuns.id, runId),
              eq(securityAuditRuns.projectId, project.id)
            )
          )
          .limit(1);

        if (!run) {
          throw new AuthError(404, 'Security audit run not found');
        }

        const issues = await tx
          .select()
          .from(securityAuditIssues)
          .where(eq(securityAuditIssues.runId, run.id))
          .orderBy(desc(securityAuditIssues.createdAt));

        return { run, issues };
      }
    );

    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string; runId: string }> }
) {
  try {
    const ctx = await requireSuperAdmin(req);
    const { id, runId } = await context.params;
    const project = await assertSuperAdminProject(ctx, id);
    const body = UpdateIssueSchema.parse(await req.json());

    const [updated] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        tx
          .update(securityAuditIssues)
          .set({ status: body.status, updatedAt: new Date() })
          .where(
            and(
              eq(securityAuditIssues.id, body.issueId),
              eq(securityAuditIssues.runId, runId),
              eq(securityAuditIssues.projectId, project.id)
            )
          )
          .returning({
            id: securityAuditIssues.id,
            status: securityAuditIssues.status,
            ruleId: securityAuditIssues.ruleId,
            urlOrFile: securityAuditIssues.urlOrFile,
            evidenceMasked: securityAuditIssues.evidenceMasked,
            title: securityAuditIssues.title,
            fingerprintHash: securityAuditIssues.fingerprintHash,
          })
    );

    if (!updated) {
      throw new AuthError(404, 'Security issue not found');
    }

    // Closed-loop learning: log false_positive / accepted_risk feedback & run Gemini FP Critic
    if (body.status === 'false_positive' || body.status === 'accepted_risk') {
      const extMatch = /\.[a-z0-9]{1,8}$/i.exec(updated.urlOrFile);
      let filePattern: string | null = extMatch ? `*${extMatch[0]}` : null;
      let learnedRegex: string | null = null;
      let criticConfidence = 70;
      let reason =
        body.feedbackReason?.trim() ||
        `Marked ${body.status} on ${updated.urlOrFile} by super admin`;

      if (body.status === 'false_positive' && resolveGeminiApiKeys(process.env).length > 0) {
        try {
          const critic = await runSecurityFpCritic({
            organizationId: ctx.orgId,
            projectId: project.id,
            userId: ctx.user.id,
            contextData: {
              ruleId: updated.ruleId,
              urlOrFile: updated.urlOrFile,
              title: updated.title,
              evidenceMasked: updated.evidenceMasked,
              userFeedback: reason,
            },
            ledgerWriter: createWebAiLedgerWriter(),
            budgetChecker: createWebAiBudgetChecker(),
          });
          if (critic.output.isLikelyFalsePositive && critic.output.criticConfidence >= 65) {
            learnedRegex = critic.output.recommendedExclusionRegex ?? null;
            filePattern = critic.output.recommendedFilePattern ?? filePattern;
            criticConfidence = critic.output.criticConfidence;
            reason = critic.output.rationale;
          }
        } catch {
          // non-blocking critic evaluation
        }
      }

      await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          await tx.insert(securityRuleFeedback).values({
            organizationId: ctx.orgId,
            projectId: project.id,
            issueId: updated.id,
            ruleId: updated.ruleId,
            filePattern,
            languageExt: extMatch ? extMatch[0] : null,
            snippetFingerprint: updated.fingerprintHash,
            feedbackType: body.status === 'false_positive' ? 'false_positive' : 'accepted_risk',
            reason,
            learnedSuppressionRegex: learnedRegex,
            criticConfidence,
            isActive: body.status === 'false_positive',
            createdByUserId: ctx.user.id,
          });
        }
      );
    }

    return NextResponse.json({ id: updated.id, status: updated.status });
  } catch (err) {
    return handleApiError(err);
  }
}
