import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { auditIssues, auditRuns, projects } from '@seo/db/schema';
import type { CwvSnapshot } from '@seo/providers';
import { AuthError, type SessionContext } from './rbac';

export interface SiteHealthHistoryItem {
  id: string;
  completedAt: string | null;
  pagesCrawled: number;
  healthScore: number | null;
  geoScore: number | null;
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  newIssuesCount: number;
  fixedIssuesCount: number;
  orphanPagesCount: number;
  hasLlmsTxt: boolean | null;
}

export interface SiteHealthCwvBundle {
  primary: CwvSnapshot | null;
  pages: CwvSnapshot[];
  fetchedAt?: string;
  partialError?: string;
}

export interface SiteHealthSummaryResponse {
  project: {
    id: string;
    name: string;
    domain: string;
    normalizedDomain: string;
  };
  latestRunStatus: {
    id: string;
    status: string;
    errorMessage: string | null;
    createdAt: string;
    startedAt: string | null;
    completedAt: string | null;
  } | null;
  latestCompletedRun: SiteHealthHistoryItem | null;
  history: SiteHealthHistoryItem[];
  cwvSnapshot: SiteHealthCwvBundle | null;
  categoryScores: Record<string, number>;
}

export async function loadSiteHealthSummary(
  ctx: SessionContext,
  projectId: string
): Promise<SiteHealthSummaryResponse> {
  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const [project] = await tx
        .select({
          id: projects.id,
          name: projects.name,
          domain: projects.domain,
          normalizedDomain: projects.normalizedDomain,
        })
        .from(projects)
        .where(eq(projects.id, projectId));

      if (!project) {
        throw new AuthError(404, 'Project not found');
      }

      const [latestAny] = await tx
        .select({
          id: auditRuns.id,
          status: auditRuns.status,
          errorMessage: auditRuns.errorMessage,
          createdAt: auditRuns.createdAt,
          startedAt: auditRuns.startedAt,
          completedAt: auditRuns.completedAt,
        })
        .from(auditRuns)
        .where(eq(auditRuns.projectId, projectId))
        .orderBy(desc(auditRuns.createdAt))
        .limit(1);

      const completedRows = await tx
        .select({
          id: auditRuns.id,
          completedAt: auditRuns.completedAt,
          pagesCrawled: auditRuns.pagesCrawled,
          healthScore: auditRuns.healthScore,
          geoScore: auditRuns.geoScore,
          criticalCount: auditRuns.criticalCount,
          warningCount: auditRuns.warningCount,
          infoCount: auditRuns.infoCount,
          newIssuesCount: auditRuns.newIssuesCount,
          fixedIssuesCount: auditRuns.fixedIssuesCount,
          orphanPagesCount: auditRuns.orphanPagesCount,
          hasLlmsTxt: auditRuns.hasLlmsTxt,
          cwvSnapshotJson: auditRuns.cwvSnapshotJson,
          categoryScoresJson: auditRuns.categoryScoresJson,
        })
        .from(auditRuns)
        .where(
          and(
            eq(auditRuns.projectId, projectId),
            eq(auditRuns.status, 'completed')
          )
        )
        .orderBy(desc(auditRuns.completedAt), desc(auditRuns.createdAt))
        .limit(12);

      const history: SiteHealthHistoryItem[] = completedRows.map((r) => ({
        id: r.id,
        completedAt: r.completedAt ? r.completedAt.toISOString() : null,
        pagesCrawled: r.pagesCrawled,
        healthScore: r.healthScore,
        geoScore: r.geoScore,
        criticalCount: r.criticalCount,
        warningCount: r.warningCount,
        infoCount: r.infoCount,
        newIssuesCount: r.newIssuesCount,
        fixedIssuesCount: r.fixedIssuesCount,
        orphanPagesCount: r.orphanPagesCount,
        hasLlmsTxt: r.hasLlmsTxt,
      }));

      const latest = completedRows[0] ?? null;

      return {
        project,
        latestRunStatus: latestAny
          ? {
              id: latestAny.id,
              status: latestAny.status,
              errorMessage: latestAny.errorMessage,
              createdAt: latestAny.createdAt.toISOString(),
              startedAt: latestAny.startedAt
                ? latestAny.startedAt.toISOString()
                : null,
              completedAt: latestAny.completedAt
                ? latestAny.completedAt.toISOString()
                : null,
            }
          : null,
        latestCompletedRun: history[0] ?? null,
        history,
        cwvSnapshot: latest?.cwvSnapshotJson
          ? (latest.cwvSnapshotJson as SiteHealthCwvBundle)
          : null,
        categoryScores: latest?.categoryScoresJson
          ? (latest.categoryScoresJson as Record<string, number>)
          : {},
      };
    }
  );
}

export interface SiteHealthIssueRow {
  id: string;
  ruleId: string;
  category: string;
  severity: 'critical' | 'warning' | 'info';
  diffStatus: 'new' | 'persisting' | 'fixed';
  url: string;
  title: string;
  description: string | null;
  recommendation: string | null;
}

export interface SiteHealthIssuesResponse {
  auditRunId: string | null;
  total: number;
  page: number;
  pageSize: number;
  categories: string[];
  issues: SiteHealthIssueRow[];
}

export async function loadSiteHealthIssues(
  ctx: SessionContext,
  projectId: string,
  filters: {
    auditRunId?: string;
    severity?: 'critical' | 'warning' | 'info';
    category?: string;
    diffStatus?: 'new' | 'persisting' | 'fixed';
    q?: string;
    page: number;
    pageSize: number;
  }
): Promise<SiteHealthIssuesResponse> {
  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const [project] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, projectId));

      if (!project) {
        throw new AuthError(404, 'Project not found');
      }

      let targetRunId = filters.auditRunId ?? null;
      if (!targetRunId) {
        const [latestCompleted] = await tx
          .select({ id: auditRuns.id })
          .from(auditRuns)
          .where(
            and(
              eq(auditRuns.projectId, projectId),
              eq(auditRuns.status, 'completed')
            )
          )
          .orderBy(desc(auditRuns.completedAt), desc(auditRuns.createdAt))
          .limit(1);
        targetRunId = latestCompleted?.id ?? null;
      }

      if (!targetRunId) {
        return {
          auditRunId: null,
          total: 0,
          page: filters.page,
          pageSize: filters.pageSize,
          categories: [],
          issues: [],
        };
      }

      const categoryRows = await tx
        .selectDistinct({ category: auditIssues.category })
        .from(auditIssues)
        .where(
          and(
            eq(auditIssues.projectId, projectId),
            eq(auditIssues.auditRunId, targetRunId)
          )
        );
      const categories = categoryRows.map((c) => c.category).sort();

      const conditions = [
        eq(auditIssues.projectId, projectId),
        eq(auditIssues.auditRunId, targetRunId),
      ];
      if (filters.severity) {
        conditions.push(eq(auditIssues.severity, filters.severity));
      }
      if (filters.category) {
        conditions.push(eq(auditIssues.category, filters.category));
      }
      if (filters.diffStatus) {
        conditions.push(eq(auditIssues.diffStatus, filters.diffStatus));
      }
      if (filters.q && filters.q.trim()) {
        const pattern = `%${filters.q.trim()}%`;
        const searchCond = or(
          ilike(auditIssues.url, pattern),
          ilike(auditIssues.title, pattern),
          ilike(auditIssues.ruleId, pattern)
        );
        if (searchCond) conditions.push(searchCond);
      }

      const whereClause = and(...conditions);

      const [countRow] = await tx
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(auditIssues)
        .where(whereClause);

      const offset = (filters.page - 1) * filters.pageSize;

      const rows = await tx
        .select({
          id: auditIssues.id,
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
        .where(whereClause)
        .orderBy(
          sql`CASE ${auditIssues.severity} WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END`,
          auditIssues.ruleId
        )
        .limit(filters.pageSize)
        .offset(offset);

      return {
        auditRunId: targetRunId,
        total: countRow?.total ?? 0,
        page: filters.page,
        pageSize: filters.pageSize,
        categories,
        issues: rows.map((r) => ({
          id: r.id,
          ruleId: r.ruleId,
          category: r.category,
          severity: r.severity as SiteHealthIssueRow['severity'],
          diffStatus: r.diffStatus as SiteHealthIssueRow['diffStatus'],
          url: r.url,
          title: r.title,
          description: r.description,
          recommendation: r.recommendation,
        })),
      };
    }
  );
}

export interface SiteHealthFix {
  ruleId: string;
  severity: 'critical' | 'warning' | 'info';
  category: string;
  title: string;
  description: string | null;
  recommendation: string | null;
  affectedPages: number;
  newPages: number;
  sampleUrls: string[];
}

export interface SiteHealthFixesResponse {
  auditRunId: string | null;
  fixes: SiteHealthFix[];
}

const SEVERITY_ORDER: Record<string, number> = { critical: 0, warning: 1, info: 2 };

/**
 * One row per distinct problem (rule + check) in the latest completed audit, with the
 * crawler's recommended solution and the affected pages. This is the actionable view;
 * loadSiteHealthIssues stays as the per-page detail list.
 */
export async function loadSiteHealthFixes(
  ctx: SessionContext,
  projectId: string,
  opts: { auditRunId?: string; sampleSize?: number } = {}
): Promise<SiteHealthFixesResponse> {
  return withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const [project] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
      if (!project) throw new AuthError(404, 'Project not found');

      let runId = opts.auditRunId ?? null;
      if (!runId) {
        const [latest] = await tx
          .select({ id: auditRuns.id })
          .from(auditRuns)
          .where(and(eq(auditRuns.projectId, projectId), eq(auditRuns.status, 'completed')))
          .orderBy(desc(auditRuns.completedAt), desc(auditRuns.createdAt))
          .limit(1);
        runId = latest?.id ?? null;
      }
      if (!runId) return { auditRunId: null, fixes: [] };

      const sample = opts.sampleSize ?? 25;
      const rows = await tx
        .select({
          ruleId: auditIssues.ruleId,
          severity: sql<string>`(array_agg(${auditIssues.severity} ORDER BY CASE ${auditIssues.severity} WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END))[1]`,
          category: sql<string>`min(${auditIssues.category})`,
          title: sql<string>`min(${auditIssues.title})`,
          description: sql<string | null>`max(${auditIssues.description})`,
          recommendation: sql<string | null>`max(${auditIssues.recommendation})`,
          affectedPages: sql<number>`count(DISTINCT ${auditIssues.url})::int`,
          newPages: sql<number>`count(DISTINCT ${auditIssues.url}) FILTER (WHERE ${auditIssues.diffStatus} = 'new')::int`,
          sampleUrls: sql<string[]>`(array_agg(DISTINCT ${auditIssues.url}))[1:${sql.raw(String(sample))}]`,
        })
        .from(auditIssues)
        .where(and(eq(auditIssues.projectId, projectId), eq(auditIssues.auditRunId, runId)))
        .groupBy(auditIssues.ruleId);

      const fixes: SiteHealthFix[] = rows
        .map((r) => ({
          ...r,
          severity: (['critical', 'warning', 'info'].includes(r.severity) ? r.severity : 'info') as SiteHealthFix['severity'],
          affectedPages: Number(r.affectedPages),
          newPages: Number(r.newPages),
          sampleUrls: r.sampleUrls ?? [],
        }))
        .sort(
          (a, b) =>
            (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3) ||
            b.affectedPages - a.affectedPages
        );
      return { auditRunId: runId, fixes };
    }
  );
}
