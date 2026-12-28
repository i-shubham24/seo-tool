import { asc, eq } from 'drizzle-orm';
import { getAppDb, withTenantContext } from '@seo/db';
import { organization, projects } from '@seo/db/schema';
import { resolveGeminiApiKeys } from '@seo/ai';
import { requireSuperAdmin } from '@/lib/rbac';
import {
  loadProjectSecurityWorkspace,
} from '@/lib/security-server';
import {
  SecurityLandingClient,
  type SecurityWorkspaceSnapshot,
} from '@/components/security/SecurityLandingClient';

export const dynamic = 'force-dynamic';

type SecurityView = 'overview' | 'findings' | 'code' | 'checklist' | 'reports' | 'evolve';

const VALID_VIEWS = new Set<SecurityView>([
  'overview',
  'findings',
  'code',
  'checklist',
  'reports',
  'evolve',
]);

export default async function SecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; view?: string }>;
}) {
  const ctx = await requireSuperAdmin();
  const sp = await searchParams;
  const activeView: SecurityView = VALID_VIEWS.has(sp.view as SecurityView)
    ? (sp.view as SecurityView)
    : 'overview';

  const organizations = await getAppDb()
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      primaryColor: organization.primaryColor,
    })
    .from(organization)
    .where(eq(organization.isArchived, false))
    .orderBy(asc(organization.name));

  const projRows = await withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) =>
      tx
        .select({
          id: projects.id,
          name: projects.name,
          domain: projects.domain,
          normalizedDomain: projects.normalizedDomain,
          isActive: projects.isActive,
        })
        .from(projects)
        .where(eq(projects.organizationId, ctx.orgId))
        .orderBy(asc(projects.name))
  );

  const selectedProjectId =
    sp.project && projRows.some((p) => p.id === sp.project)
      ? sp.project
      : projRows[0]?.id ?? null;

  const workspaceData = selectedProjectId
    ? await loadProjectSecurityWorkspace(ctx, selectedProjectId)
    : null;

  const workspace: SecurityWorkspaceSnapshot | null = workspaceData
    ? {
        runs: workspaceData.runs.map((r) => ({
          ...r,
          categoryScoresJson: (r.categoryScoresJson ?? {}) as Record<string, number>,
          summaryJson: (r.summaryJson ?? {}) as Record<string, unknown>,
        })),
        latestRun: workspaceData.latestRun
          ? {
              ...workspaceData.latestRun,
              categoryScoresJson: (workspaceData.latestRun.categoryScoresJson ??
                {}) as Record<string, number>,
              summaryJson: (workspaceData.latestRun.summaryJson ?? {}) as Record<
                string,
                unknown
              >,
            }
          : null,
        latestIssues: workspaceData.latestIssues,
        checklistItems: workspaceData.checklistItems,
        checklistStats: workspaceData.checklistStats,
        repoConnections: workspaceData.repoConnections,
        latestPublication: workspaceData.latestPublication,
      }
    : null;

  const poolKeys = resolveGeminiApiKeys(process.env, {
    suite: 'security',
    forceVendor: 'google',
  });
  const dedicatedSecurityKeysCount = [
    ...(process.env.SECURITY_GEMINI_API_KEYS?.split(',') ?? []),
    process.env.SECURITY_GEMINI_API_KEY ?? '',
  ]
    .map((k) => k.trim())
    .filter(Boolean).length;

  return (
    <SecurityLandingClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      activeOrg={ctx.organization}
      organizations={organizations}
      projects={projRows}
      selectedProjectId={selectedProjectId}
      activeView={activeView}
      geminiStatus={{
        geminiConfigured: poolKeys.length > 0,
        dedicatedSecurityKeysCount,
        totalGeminiPoolCount: poolKeys.length,
      }}
      workspace={workspace}
    />
  );
}
