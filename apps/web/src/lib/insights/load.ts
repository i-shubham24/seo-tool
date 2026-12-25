import { and, desc, eq, gte, ne, sql } from 'drizzle-orm';
import { effectiveAuditSeverity } from '@seo/providers';
import type { Database } from '@seo/db';
import {
  auditIssues,
  auditRuns,
  clientReports,
  cmsPublishLog,
  competitorPageSnapshots,
  competitorPageWatches,
  geoPromptMonitors,
  projectAutomations,
  geoPromptRuns,
  projects,
  seoDriftBaselines,
  seoTasks,
  serpFeatureSnapshots,
  sitemapWatchSnapshots,
  vGscAnomalies,
  vGscDecliningPages,
} from '@seo/db/schema';
import {
  deriveAudit,
  deriveCompetitorChanges,
  deriveDecliningPages,
  deriveDrift,
  deriveGeoCitations,
  deriveMonitoringGaps,
  derivePublishing,
  deriveReports,
  deriveSitemap,
  deriveSnippets,
  deriveTasks,
  deriveTrafficAnomaly,
  filterForAudience,
  sortInsights,
  type Insight,
} from './derive';

const DAY = 86_400_000;

/** Runs one query; a missing table/permission must never break the whole feed. */
async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/**
 * Builds the insight feed for one project inside an existing RLS tenant transaction.
 * Client roles only receive audience 'all' items (and RLS already hides agency tables).
 */
export async function loadProjectInsights(
  tx: Database,
  projectId: string,
  opts: { isAgency: boolean; now?: Date }
): Promise<Insight[]> {
  const now = opts.now ?? new Date();
  const since14 = new Date(now.getTime() - 14 * DAY);
  const since7 = new Date(now.getTime() - 7 * DAY);
  const agency = opts.isAgency;

  const [anomaly, declining, audits, reports, tasks, geo, publishing] = await Promise.all([
    safe(
      () => tx.select().from(vGscAnomalies).where(eq(vGscAnomalies.projectId, projectId)).limit(1),
      []
    ),
    safe(
      () =>
        tx
          .select({
            page: vGscDecliningPages.page,
            recentClicks: vGscDecliningPages.recentClicks,
            prevClicks: vGscDecliningPages.prevClicks,
            clickChangePct: vGscDecliningPages.clickChangePct,
          })
          .from(vGscDecliningPages)
          .where(eq(vGscDecliningPages.projectId, projectId))
          .limit(200),
      []
    ),
    safe(
      () =>
        tx
          .select({
            id: auditRuns.id,
            status: auditRuns.status,
            healthScore: auditRuns.healthScore,
            criticalCount: auditRuns.criticalCount,
            newIssuesCount: auditRuns.newIssuesCount,
            fixedIssuesCount: auditRuns.fixedIssuesCount,
            completedAt: auditRuns.completedAt,
            createdAt: auditRuns.createdAt,
            errorMessage: auditRuns.errorMessage,
          })
          .from(auditRuns)
          .where(eq(auditRuns.projectId, projectId))
          .orderBy(desc(auditRuns.createdAt))
          .limit(6),
      []
    ),
    safe(
      () =>
        tx
          .select({ title: clientReports.title, publishedAt: clientReports.publishedAt })
          .from(clientReports)
          .where(
            and(
              eq(clientReports.projectId, projectId),
              eq(clientReports.publishedToClient, true),
              gte(clientReports.publishedAt, since14)
            )
          )
          .orderBy(desc(clientReports.publishedAt))
          .limit(3),
      []
    ),
    safe(
      () =>
        tx
          .select({
            id: seoTasks.id,
            title: seoTasks.title,
            status: seoTasks.status,
            source: seoTasks.source,
            approvalStatus: seoTasks.approvalStatus,
            publishPayloadJson: seoTasks.publishPayloadJson,
            clientVisible: seoTasks.clientVisible,
            createdAt: seoTasks.createdAt,
            updatedAt: seoTasks.updatedAt,
          })
          .from(seoTasks)
          // Clients only ever see client-visible tasks, even when the feed is built by agency
          // staff for a publication (spec 14); RLS alone cannot hide them then.
          .where(and(eq(seoTasks.projectId, projectId), agency ? undefined : eq(seoTasks.clientVisible, true)))
          .orderBy(desc(seoTasks.updatedAt))
          .limit(300),
      []
    ),
    safe(
      () =>
        tx
          .select({
            monitorId: geoPromptRuns.monitorId,
            promptText: geoPromptMonitors.promptText,
            engine: geoPromptRuns.engine,
            brandMentioned: geoPromptRuns.brandMentioned,
            checkedAt: geoPromptRuns.checkedAt,
          })
          .from(geoPromptRuns)
          .innerJoin(geoPromptMonitors, eq(geoPromptMonitors.id, geoPromptRuns.monitorId))
          .where(and(eq(geoPromptRuns.projectId, projectId), gte(geoPromptRuns.checkedAt, new Date(now.getTime() - 60 * DAY))))
          .orderBy(desc(geoPromptRuns.checkedAt))
          .limit(500),
      []
    ),
    safe(
      () =>
        tx
          .select({
            targetUrl: cmsPublishLog.targetUrl,
            status: cmsPublishLog.status,
            errorMessage: cmsPublishLog.errorMessage,
            createdAt: cmsPublishLog.createdAt,
          })
          .from(cmsPublishLog)
          // CMS publish history is agency-only (RLS); never read it for a client feed.
          .where(and(eq(cmsPublishLog.projectId, projectId), gte(cmsPublishLog.createdAt, since14), agency ? undefined : sql`false`))
          .orderBy(desc(cmsPublishLog.createdAt))
          .limit(50),
      []
    ),
  ]);

  const a = anomaly[0];
  const items: Insight[] = [
    ...deriveTrafficAnomaly(
      a
        ? {
            clicksZScore: Number(a.clicksZScore),
            recentAvgClicks: Number(a.recentAvgClicks),
            baselineAvgClicks: Number(a.baselineAvgClicks),
            baselineDays: a.baselineDays,
            recentDays: a.recentDays,
          }
        : null,
      now
    ),
    ...deriveDecliningPages(
      declining.map((d) => ({ ...d, clickChangePct: d.clickChangePct === null ? null : Number(d.clickChangePct) })),
      now
    ),
    ...deriveAudit(await withDistinctProblems(tx, audits), now),
    ...deriveReports(reports, now),
    ...deriveGeoCitations(geo, now),
    ...deriveTasks(
      tasks.map((t) => ({ ...t, hasPublishPayload: t.publishPayloadJson !== null && t.publishPayloadJson !== undefined })),
      now
    ),
    ...derivePublishing(publishing, now),
  ];

  if (agency) {
    const [sitemap, drift, compChanges, snippets] = await Promise.all([
      safe(
        () =>
          tx
            .select()
            .from(sitemapWatchSnapshots)
            .where(and(eq(sitemapWatchSnapshots.projectId, projectId), gte(sitemapWatchSnapshots.checkedAt, since14)))
            .orderBy(desc(sitemapWatchSnapshots.checkedAt))
            .limit(1),
        []
      ),
      safe(
        () =>
          tx
            .select({
              targetUrl: seoDriftBaselines.targetUrl,
              driftDetected: seoDriftBaselines.driftDetected,
              driftSummaryJson: seoDriftBaselines.driftSummaryJson,
              lastCheckedAt: seoDriftBaselines.lastCheckedAt,
            })
            .from(seoDriftBaselines)
            .where(eq(seoDriftBaselines.projectId, projectId)),
        []
      ),
      safe(
        () =>
          tx
            .select({
              competitorDomain: competitorPageWatches.competitorDomain,
              label: competitorPageWatches.label,
              diffSummary: competitorPageSnapshots.diffSummary,
              capturedAt: competitorPageSnapshots.capturedAt,
            })
            .from(competitorPageSnapshots)
            .innerJoin(competitorPageWatches, eq(competitorPageWatches.id, competitorPageSnapshots.watchId))
            .where(
              and(
                eq(competitorPageSnapshots.projectId, projectId),
                eq(competitorPageSnapshots.changedFromPrev, true),
                gte(competitorPageSnapshots.capturedAt, since7)
              )
            )
            .orderBy(desc(competitorPageSnapshots.capturedAt))
            .limit(50),
        []
      ),
      safe(
        () =>
          tx
            .select({
              query: serpFeatureSnapshots.query,
              competitorOwnerDomain: serpFeatureSnapshots.competitorOwnerDomain,
              clientOwnsSnippet: serpFeatureSnapshots.clientOwnsSnippet,
              capturedAt: serpFeatureSnapshots.capturedAt,
            })
            .from(serpFeatureSnapshots)
            .where(and(eq(serpFeatureSnapshots.projectId, projectId), gte(serpFeatureSnapshots.capturedAt, new Date(now.getTime() - 30 * DAY))))
            .orderBy(desc(serpFeatureSnapshots.capturedAt))
            .limit(200),
        []
      ),
    ]);
    const [geoMonitors, automation] = await Promise.all([
      safe(
        () =>
          tx
            .select({ id: geoPromptMonitors.id })
            .from(geoPromptMonitors)
            .where(and(eq(geoPromptMonitors.projectId, projectId), eq(geoPromptMonitors.isActive, true)))
            .limit(1),
        []
      ),
      safe(
        () =>
          tx
            .select({ enableSitemapWatcher: projectAutomations.enableSitemapWatcher })
            .from(projectAutomations)
            .where(eq(projectAutomations.projectId, projectId))
            .limit(1),
        []
      ),
    ]);
    items.push(
      ...deriveMonitoringGaps(
        {
          hasCompletedAudit: audits.some((r) => r.status === 'completed'),
          geoPromptCount: geoMonitors.length,
          sitemapWatcherOn: Boolean(automation[0]?.enableSitemapWatcher),
          driftBaselineCount: drift.length,
        },
        now
      )
    );
    const s = sitemap[0];
    items.push(
      ...deriveSitemap(
        s
          ? {
              totalUrls: s.totalUrls,
              addedUrls: Array.isArray(s.addedUrlsJson) ? (s.addedUrlsJson as string[]) : [],
              removedUrls: Array.isArray(s.removedUrlsJson) ? (s.removedUrlsJson as string[]) : [],
              brokenSample: Array.isArray(s.brokenSampleJson)
                ? (s.brokenSampleJson as Array<{ url: string; status: number }>)
                : [],
              checkedAt: s.checkedAt,
            }
          : null,
        now
      ),
      ...deriveDrift(
        drift.map((d) => ({
          targetUrl: d.targetUrl,
          driftDetected: d.driftDetected,
          findings: Array.isArray(d.driftSummaryJson) ? d.driftSummaryJson.length : 0,
          lastCheckedAt: d.lastCheckedAt,
        })),
        now
      ),
      ...deriveCompetitorChanges(compChanges, now),
      ...deriveSnippets(snippets, now)
    );
  }

  return sortInsights(filterForAudience(items, agency)).map((i) => ({ ...i, projectId }));
}

/** Agency home: insights across every active project in the current organization. */
export async function loadOrgInsights(
  tx: Database,
  orgId: string,
  opts: { now?: Date; limit?: number } = {}
): Promise<Insight[]> {
  const rows = await tx
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(and(eq(projects.organizationId, orgId), eq(projects.isActive, true)))
    .limit(50);
  if (rows.length === 0) return [];
  const perProject = await Promise.all(
    rows.map(async (p) =>
      (await loadProjectInsights(tx, p.id, { isAgency: true, now: opts.now })).map((i) => ({
        ...i,
        projectName: p.name,
      }))
    )
  );
  return sortInsights(perProject.flat()).slice(0, opts.limit ?? 12);
}


/**
 * The fix list shows each audit rule once; the run counters count every page.
 * Attach distinct-problem counts to the latest completed run so insights match
 * what people see in Site Health.
 */
async function withDistinctProblems<T extends { id: string; status: string; healthScore: number | null }>(
  tx: Database,
  runs: T[]
): Promise<Array<T & { distinctProblems?: number; distinctCritical?: number }>> {
  const latest = runs.find((r) => r.status === 'completed' && r.healthScore !== null);
  if (!latest) return runs;
  try {
    const rows = await tx
      .selectDistinct({ ruleId: auditIssues.ruleId, severity: auditIssues.severity })
      .from(auditIssues)
      .where(and(eq(auditIssues.auditRunId, latest.id), ne(auditIssues.diffStatus, 'fixed')));
    const byRule = new Map<string, string>();
    for (const r of rows) {
      const sev = effectiveAuditSeverity(r.ruleId, r.severity);
      if (byRule.get(r.ruleId) !== 'critical') byRule.set(r.ruleId, sev);
    }
    const distinctCritical = [...byRule.values()].filter((v) => v === 'critical').length;
    return runs.map((r) =>
      r === latest ? { ...r, distinctProblems: byRule.size, distinctCritical } : r
    );
  } catch {
    return runs;
  }
}
