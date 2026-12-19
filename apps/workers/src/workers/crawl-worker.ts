import { and, desc, eq, gte, ne, sql } from 'drizzle-orm';
import { getAdminDb, type Database } from '@seo/db';
import {
  apiUsageLedger,
  auditIssues,
  auditRuns,
  gscDailyMetrics,
  projects,
} from '@seo/db/schema';
import {
  AuditBlockedError,
  AuditExecutionError,
  AuditRedirectError,
  AuditUnreachableError,
  SquirrelScanProvider,
  computeAuditDiff,
  fetchPageSpeedSnapshot,
  type AuditProvider,
  type CwvSnapshot,
  type NormalizedAuditIssue,
} from '@seo/providers';
import { CrawlJobPayloadSchema, type CrawlJobPayload } from '../queues.js';

function isoDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface CwvBundle {
  primary: CwvSnapshot | null;
  pages: CwvSnapshot[];
  fetchedAt: string;
  partialError?: string;
}

export interface CrawlWorkerResult {
  auditRunId: string;
  status: 'completed' | 'failed';
  pagesCrawled?: number;
  healthScore?: number;
  newIssuesCount?: number;
  fixedIssuesCount?: number;
  errorMessage?: string;
}

async function collectMobileCwv(
  db: Database,
  project: { id: string; organizationId: string; normalizedDomain: string }
): Promise<CwvBundle> {
  const fetchedAt = new Date().toISOString();
  const isMock = process.env.MOCK_FREE_PROVIDERS === 'true' || process.env.MOCK_AUDIT_PROVIDER === 'true';

  if (!isMock && !process.env.PAGESPEED_API_KEY) {
    return {
      primary: null,
      pages: [],
      fetchedAt,
      partialError: 'PAGESPEED_API_KEY is not configured; Mobile CWV skipped.',
    };
  }

  const homepageUrl = `https://${project.normalizedDomain}/`;

  // Top 5 highest-impression distinct landing pages from GSC (trailing 28d)
  const topGscPages = await db
    .select({
      page: gscDailyMetrics.page,
      impressions: sql<number>`SUM(${gscDailyMetrics.impressions})::int`,
    })
    .from(gscDailyMetrics)
    .where(
      and(
        eq(gscDailyMetrics.projectId, project.id),
        gte(gscDailyMetrics.metricDate, isoDaysAgo(30))
      )
    )
    .groupBy(gscDailyMetrics.page)
    .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`))
    .limit(6);

  const candidateUrls = [homepageUrl];
  for (const row of topGscPages) {
    if (candidateUrls.length >= 6) break;
    if (row.page && !candidateUrls.includes(row.page)) {
      candidateUrls.push(row.page);
    }
  }

  const snapshots: CwvSnapshot[] = [];
  const errors: string[] = [];

  for (let i = 0; i < candidateUrls.length; i++) {
    const targetUrl = candidateUrls[i];
    if (!targetUrl) continue;

    if (i > 0 && !isMock) {
      await sleep(1_000); // 1 req/sec rate limit
    }

    try {
      const snap = await fetchPageSpeedSnapshot(targetUrl, 'mobile');
      snapshots.push({ ...snap, url: targetUrl });

      await db.insert(apiUsageLedger).values({
        organizationId: project.organizationId,
        projectId: project.id,
        provider: 'pagespeed',
        endpoint: 'pagespeedonline/v5/runPagespeed',
        queueMode: 'local',
        estimatedCostMicroUsd: 0,
        cacheHit: false,
        metadataJson: { url: targetUrl, strategy: 'mobile' },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PageSpeed request failed';
      errors.push(`${targetUrl}: ${msg}`);
    }
  }

  return {
    primary: snapshots[0] ?? null,
    pages: snapshots,
    fetchedAt,
    ...(errors.length > 0 ? { partialError: errors.slice(0, 3).join('; ') } : {}),
  };
}

export async function processCrawlJob(
  rawPayload: unknown,
  deps: {
    db?: Database;
    auditProvider?: AuditProvider;
  } = {}
): Promise<CrawlWorkerResult> {
  const payload: CrawlJobPayload = CrawlJobPayloadSchema.parse(rawPayload);
  const db = deps.db ?? getAdminDb();
  const auditProvider = deps.auditProvider ?? new SquirrelScanProvider();

  // 1. Mark audit_runs.status = 'running'
  await db
    .update(auditRuns)
    .set({ status: 'running', startedAt: new Date() })
    .where(eq(auditRuns.id, payload.auditRunId));

  const [project] = await db
    .select({
      id: projects.id,
      organizationId: projects.organizationId,
      normalizedDomain: projects.normalizedDomain,
    })
    .from(projects)
    .where(eq(projects.id, payload.projectId));

  if (!project) {
    const errorMessage = 'Project not found for audit run';
    await db
      .update(auditRuns)
      .set({ status: 'failed', completedAt: new Date(), errorMessage })
      .where(eq(auditRuns.id, payload.auditRunId));
    return { auditRunId: payload.auditRunId, status: 'failed', errorMessage };
  }

  // 2. Execute AuditProvider (SquirrelScan CLI)
  let auditResult;
  try {
    auditResult = await auditProvider.runAudit({
      domain: project.normalizedDomain,
      level: payload.level,
      maxPages: payload.maxPages,
      disableDiscoveryProbes: payload.disableDiscoveryProbes,
      ...(payload.fixtureName ? { fixtureName: payload.fixtureName } : {}),
    });
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message.slice(0, 1000) : 'Audit execution failed';
    const exitCode =
      err instanceof AuditBlockedError ||
      err instanceof AuditRedirectError ||
      err instanceof AuditUnreachableError ||
      err instanceof AuditExecutionError
        ? err.exitCode
        : null;

    await db
      .update(auditRuns)
      .set({
        status: 'failed',
        completedAt: new Date(),
        errorMessage,
      })
      .where(eq(auditRuns.id, payload.auditRunId));

    await db.insert(apiUsageLedger).values({
      organizationId: project.organizationId,
      projectId: project.id,
      provider: 'squirrelscan',
      endpoint: 'squirrel audit',
      queueMode: 'local',
      estimatedCostMicroUsd: 0,
      cacheHit: false,
      metadataJson: { exitCode, failed: true, auditRunId: payload.auditRunId },
    });

    return {
      auditRunId: payload.auditRunId,
      status: 'failed',
      errorMessage,
    };
  }

  // 3. Query previous completed run & active issues for regression diff
  const [prevRun] = await db
    .select({ id: auditRuns.id })
    .from(auditRuns)
    .where(
      and(
        eq(auditRuns.projectId, project.id),
        eq(auditRuns.status, 'completed'),
        ne(auditRuns.id, payload.auditRunId)
      )
    )
    .orderBy(desc(auditRuns.completedAt))
    .limit(1);

  let previousIssues: NormalizedAuditIssue[] = [];
  if (prevRun) {
    const prevRows = await db
      .select()
      .from(auditIssues)
      .where(
        and(
          eq(auditIssues.auditRunId, prevRun.id),
          ne(auditIssues.diffStatus, 'fixed')
        )
      );

    previousIssues = prevRows.map((row) => ({
      ruleId: row.ruleId,
      category: row.category,
      severity: row.severity as NormalizedAuditIssue['severity'],
      url: row.url,
      title: row.title,
      description: row.description ?? undefined,
      recommendation: row.recommendation ?? undefined,
      fingerprintHash: row.fingerprintHash,
      metadata: (row.metadataJson as Record<string, unknown>) ?? {},
    }));
  }

  const diff = computeAuditDiff({
    currentIssues: auditResult.issues,
    previousIssues,
    currentSkippedRuleIds: auditResult.skippedRuleIds,
  });

  // 4. Collect Mobile CWV for homepage + top 5 GSC pages (graceful degradation)
  const cwvBundle = await collectMobileCwv(db, project);

  // 5. Persist issues + update audit_runs + log ledger inside transaction
  await db.transaction(async (tx) => {
    for (let i = 0; i < diff.issues.length; i += 500) {
      const batch = diff.issues.slice(i, i + 500);
      if (batch.length === 0) continue;
      await tx.insert(auditIssues).values(
        batch.map((issue) => ({
          organizationId: project.organizationId,
          projectId: project.id,
          auditRunId: payload.auditRunId,
          ruleId: issue.ruleId,
          category: issue.category,
          severity: issue.severity,
          url: issue.url,
          title: issue.title,
          description: issue.description ?? null,
          recommendation: issue.recommendation ?? null,
          fingerprintHash: issue.fingerprintHash,
          diffStatus: issue.diffStatus,
          metadataJson: issue.metadata,
        }))
      );
    }

    await tx
      .update(auditRuns)
      .set({
        status: 'completed',
        completedAt: new Date(),
        pagesCrawled: auditResult.pagesCrawled,
        healthScore: auditResult.healthScore,
        geoScore: auditResult.geoScore,
        criticalCount: diff.activeCriticalCount,
        warningCount: diff.activeWarningCount,
        infoCount: diff.activeInfoCount,
        newIssuesCount: diff.newIssuesCount,
        fixedIssuesCount: diff.fixedIssuesCount,
        orphanPagesCount: auditResult.orphanPagesCount,
        hasLlmsTxt: auditResult.hasLlmsTxt,
        cwvSnapshotJson: cwvBundle,
        categoryScoresJson: auditResult.categoryScores,
        rawSummaryJson: {
          skippedRulesCount: auditResult.skippedRulesCount,
          skippedRuleIds: auditResult.skippedRuleIds,
          skippedUnchangedCount: diff.skippedUnchangedCount,
          persistingIssuesCount: diff.persistingIssuesCount,
        },
        errorMessage: null,
      })
      .where(eq(auditRuns.id, payload.auditRunId));

    await tx.insert(apiUsageLedger).values({
      organizationId: project.organizationId,
      projectId: project.id,
      provider: 'squirrelscan',
      endpoint: 'squirrel audit',
      queueMode: 'local',
      estimatedCostMicroUsd: 0,
      cacheHit: false,
      metadataJson: {
        auditRunId: payload.auditRunId,
        pagesCrawled: auditResult.pagesCrawled,
        healthScore: auditResult.healthScore,
        newIssuesCount: diff.newIssuesCount,
        fixedIssuesCount: diff.fixedIssuesCount,
      },
    });
  });

  return {
    auditRunId: payload.auditRunId,
    status: 'completed',
    pagesCrawled: auditResult.pagesCrawled,
    healthScore: auditResult.healthScore,
    newIssuesCount: diff.newIssuesCount,
    fixedIssuesCount: diff.fixedIssuesCount,
  };
}
