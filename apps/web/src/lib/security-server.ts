import { and, desc, eq } from 'drizzle-orm';
import {
  createPostgresSecurityIntelCache,
  ensureProjectSecurityChecklistSeeded,
  getAppDb,
  persistCompletedSecurityRun,
  withTenantContext,
} from '@seo/db';
import {
  projects,
  securityAuditIssues,
  securityAuditRuns,
  securityChecklistItems,
  securityPublications,
  securityRepoConnections,
} from '@seo/db/schema';
import {
  deduplicateChecklistUpdates,
  runLiveSecurityScan,
  scanCodeFileEntries,
  scoreToGrade,
  type CodeFileEntry,
  type SecurityChecklistUpdate,
  type SecurityFinding,
} from '@seo/providers/security';
import { AuthError, type SessionContext } from '@/lib/rbac';

export async function assertSuperAdminProject(
  ctx: SessionContext,
  projectId: string
) {
  if (ctx.role !== 'agency_super_admin') {
    throw new AuthError(403, 'Forbidden: Super admin role required');
  }

  const row = await withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const [proj] = await tx
        .select({
          id: projects.id,
          organizationId: projects.organizationId,
          name: projects.name,
          domain: projects.domain,
          normalizedDomain: projects.normalizedDomain,
        })
        .from(projects)
        .where(
          and(eq(projects.id, projectId), eq(projects.organizationId, ctx.orgId))
        )
        .limit(1);
      return proj ?? null;
    }
  );

  if (!row) {
    throw new AuthError(404, 'Project not found');
  }
  return row;
}

export function computeChecklistStats(
  items: Array<{ checklistScope: string; status: string }>
) {
  const tally = (scope: string) => {
    const sub = items.filter((i) => i.checklistScope === scope);
    return {
      total: sub.length,
      pass: sub.filter((i) => i.status === 'pass').length,
      fail: sub.filter((i) => i.status === 'fail').length,
      warn: sub.filter((i) => i.status === 'warn').length,
      pending: sub.filter((i) => i.status === 'pending').length,
      notApplicable: sub.filter((i) => i.status === 'not_applicable').length,
    };
  };
  return {
    production103: tally('production_103'),
    architectureResilience: tally('architecture_resilience'),
  };
}

export async function loadProjectSecurityWorkspace(
  ctx: SessionContext,
  projectId: string
) {
  const project = await assertSuperAdminProject(ctx, projectId);

  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      await ensureProjectSecurityChecklistSeeded(tx, ctx.orgId, project.id);

      const runs = await tx
        .select()
        .from(securityAuditRuns)
        .where(eq(securityAuditRuns.projectId, project.id))
        .orderBy(desc(securityAuditRuns.createdAt))
        .limit(15);

      const latestCompleted =
        runs.find((r) => r.status === 'completed') ?? runs[0] ?? null;

      const latestIssues = latestCompleted
        ? await tx
            .select()
            .from(securityAuditIssues)
            .where(eq(securityAuditIssues.runId, latestCompleted.id))
            .orderBy(desc(securityAuditIssues.createdAt))
            .limit(200)
        : [];

      const checklistItems = await tx
        .select()
        .from(securityChecklistItems)
        .where(eq(securityChecklistItems.projectId, project.id));

      checklistItems.sort(
        (a, b) => (a.itemNumber ?? 999) - (b.itemNumber ?? 999)
      );

      const repoConnections = await tx
        .select({
          id: securityRepoConnections.id,
          provider: securityRepoConnections.provider,
          repoRole: securityRepoConnections.repoRole,
          repoLabel: securityRepoConnections.repoLabel,
          repoUrl: securityRepoConnections.repoUrl,
          defaultBranch: securityRepoConnections.defaultBranch,
          isPrivate: securityRepoConnections.isPrivate,
          lastScannedCommit: securityRepoConnections.lastScannedCommit,
          lastScannedAt: securityRepoConnections.lastScannedAt,
          lastError: securityRepoConnections.lastError,
        })
        .from(securityRepoConnections)
        .where(eq(securityRepoConnections.projectId, project.id));

      const [latestPublication] = await tx
        .select()
        .from(securityPublications)
        .where(eq(securityPublications.projectId, project.id))
        .orderBy(desc(securityPublications.publishedAt))
        .limit(1);

      return {
        project,
        runs,
        latestRun: latestCompleted,
        latestIssues,
        checklistItems,
        checklistStats: computeChecklistStats(checklistItems),
        repoConnections,
        repoConnection: repoConnections[0] ?? null,
        latestPublication: latestPublication ?? null,
      };
    }
  );
}

/**
 * Executes fast live passive URL scans and/or uploaded lockfile/snippet scans inline
 * (under strict caps) so super-admins receive immediate results without waiting for
 * remote Git cloning.
 */
export async function executeInlineSecurityScan(input: {
  ctx: SessionContext;
  project: { id: string; organizationId: string; normalizedDomain: string };
  scanType: 'live' | 'repo' | 'full';
  inlineFiles?: CodeFileEntry[];
}) {
  const { ctx, project, scanType, inlineFiles } = input;
  const cache = createPostgresSecurityIntelCache(getAppDb());

  const [createdRun] = await withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      await ensureProjectSecurityChecklistSeeded(tx, ctx.orgId, project.id);
      return tx
        .insert(securityAuditRuns)
        .values({
          organizationId: ctx.orgId,
          projectId: project.id,
          scanType,
          triggerSource: 'manual',
          status: 'running',
          createdByUserId: ctx.user.id,
          startedAt: new Date(),
        })
        .returning({ id: securityAuditRuns.id });
    }
  );

  const runId = createdRun!.id;

  try {
    const allFindings: SecurityFinding[] = [];
    const allUpdates: SecurityChecklistUpdate[] = [];
    const categoryScores: Record<string, number> = {};
    const summary: Record<string, unknown> = { scanType, execution: 'inline' };

    let liveScore: number | null = null;
    let codeScore: number | null = null;

    if (scanType === 'live' || scanType === 'full') {
      const live = await runLiveSecurityScan(project.normalizedDomain, { cache });
      liveScore = live.overallScore;
      allFindings.push(...live.findings);
      allUpdates.push(...live.checklistUpdates);
      Object.assign(categoryScores, live.categoryScores);
      summary.live = live.summary;
    }

    if ((scanType === 'repo' || scanType === 'full') && inlineFiles?.length) {
      const code = await scanCodeFileEntries(inlineFiles, { cache });
      codeScore = code.overallScore;
      allFindings.push(...code.findings);
      allUpdates.push(...code.checklistUpdates);
      Object.assign(categoryScores, code.categoryScores);
      summary.code = {
        filesScanned: code.filesScanned,
        dependenciesChecked: code.dependenciesChecked,
        vulnerableDependencies: code.vulnerableDependencies,
      };
    }

    const overallScore =
      liveScore !== null && codeScore !== null
        ? Math.round((liveScore + codeScore) / 2)
        : liveScore ?? codeScore ?? 100;

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        await persistCompletedSecurityRun(tx, {
          organizationId: ctx.orgId,
          projectId: project.id,
          runId,
          overallScore,
          grade: scoreToGrade(overallScore),
          categoryScores,
          summary,
          toolVersions: {
            engine: 'assignxperts-security-v1',
            osvApi: 'v1',
            mdnObservatory: 'v2',
          },
          findings: allFindings,
          checklistUpdates: deduplicateChecklistUpdates(allUpdates),
        });
      }
    );

    return { runId, status: 'completed' as const, overallScore };
  } catch (err) {
    const safeMsg = (err instanceof Error ? err.message : String(err)).slice(0, 400);
    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        await tx
          .update(securityAuditRuns)
          .set({
            status: 'failed',
            errorMessage: safeMsg,
            completedAt: new Date(),
          })
          .where(eq(securityAuditRuns.id, runId));
      }
    );
    throw err;
  }
}
