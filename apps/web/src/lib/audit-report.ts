import { and, desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { auditIssues, auditRuns, projects } from '@seo/db/schema';
import { normalizeAuditFixes, type ClientAuditReport } from '@seo/providers';
import { AuthError, type SessionContext } from './rbac';

/** Builds the client audit report model for a project's latest completed run (RLS-scoped, $0). */
export async function loadClientAuditReport(
  ctx: SessionContext,
  projectId: string,
  auditRunId?: string
): Promise<ClientAuditReport | null> {
  return withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
    const [project] = await tx
      .select({ id: projects.id, name: projects.name, domain: projects.normalizedDomain })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!project) throw new AuthError(404, 'Project not found');

    const [run] = await tx
      .select()
      .from(auditRuns)
      .where(
        and(
          eq(auditRuns.projectId, projectId),
          eq(auditRuns.status, 'completed'),
          ...(auditRunId ? [eq(auditRuns.id, auditRunId)] : [])
        )
      )
      .orderBy(desc(auditRuns.completedAt), desc(auditRuns.createdAt))
      .limit(1);
    if (!run) return null;

    const rows = await tx
      .select({
        ruleId: auditIssues.ruleId,
        severity: auditIssues.severity,
        category: auditIssues.category,
        url: auditIssues.url,
        title: auditIssues.title,
        description: auditIssues.description,
        recommendation: auditIssues.recommendation,
        metadata: auditIssues.metadataJson,
      })
      .from(auditIssues)
      .where(and(eq(auditIssues.projectId, projectId), eq(auditIssues.auditRunId, run.id)));

    const cats = (run.categoryScoresJson ?? {}) as Record<string, unknown>;
    return {
      projectName: project.name,
      domain: project.domain,
      crawlDate: (run.completedAt ?? run.createdAt).toISOString(),
      pagesAudited: run.pagesCrawled,
      healthScore: run.healthScore,
      aiReadinessScore: run.geoScore,
      hasLlmsTxt: run.hasLlmsTxt,
      categoryScores: Object.fromEntries(
        Object.entries(cats).filter((e): e is [string, number] => typeof e[1] === 'number')
      ),
      fixes: normalizeAuditFixes(rows.map((r) => ({ ...r, metadata: (r.metadata ?? {}) as Record<string, unknown> }))),
    };
  });
}
