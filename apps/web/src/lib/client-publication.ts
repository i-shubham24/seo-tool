import { and, desc, eq, isNotNull, lt, notInArray, sql } from 'drizzle-orm';
import { withTenantContext, type Database } from '@seo/db';
import {
  auditRuns,
  clientPublications,
  pageInspections,
  projects,
  rankHistory,
  trackedKeywords,
  user,
} from '@seo/db/schema';
import {
  loadAnalyticsVisualsWithBreakdowns,
  loadDbAnalyticsVisuals,
} from './analytics-visuals';
import { loadCwvAndBotLogs } from './cwv-logs';
import { loadProjectInsights } from './insights/load';
import { loadProAnalytics } from './pro-analytics';
import { loadProjectOverview } from './project-overview';
import { isPageInspectionRunning } from './queues';
import { AuthError, type SessionContext } from './rbac';
import { loadSiteHealthSummary, type SiteHealthSummaryResponse } from './site-health';

/**
 * Publish to client (spec 14). A publication is the frozen copy of what the client portal
 * may show. Finished audit runs and Page check batches never change, so they are pinned by
 * id; data that keeps changing is copied into snapshot_json.
 */

export interface PublicationSnapshot {
  overview?: unknown;
  healthSummary?: SiteHealthSummaryResponse;
  cwvAndLogs?: unknown;
  analyticsVisuals?: unknown;
  proAnalytics?: unknown;
  insights?: unknown;
  rankings?: unknown;
}

export interface ClientPublication {
  id: string;
  projectId: string;
  publishedAt: string;
  publishedBy: string | null;
  auditRunId: string | null;
  pageCheckBatchId: string | null;
  sections: string[];
  snapshot: PublicationSnapshot;
}

export interface PublicationStatus {
  latest: { publishedAt: string; publishedByName: string | null; sections: string[] } | null;
  /** What a Publish press would include right now. */
  available: {
    auditRun: { id: string; completedAt: string | null; pagesCrawled: number } | null;
    pageCheck: { batchId: string; pages: number; inspectedAt: string } | null;
    auditRunning: boolean;
    pageCheckRunning: boolean;
  };
  /** True when newer results exist than the ones the client sees. */
  hasUnpublishedChanges: boolean;
}

export const PUBLICATION_SECTION_LABELS: Record<string, string> = {
  overview: 'Overview and analytics',
  audit: 'Site audit',
  performance: 'Performance',
  pageCheck: 'Page check',
  rankings: 'Rankings',
  insights: 'Insights',
};

/** A second Publish press within the cooldown; shown to the user as a 409. */
export class PublishTooSoonError extends Error {
  readonly status = 409;
  constructor() {
    super('This project was published moments ago. Wait a few seconds and try again.');
    this.name = 'PublishTooSoonError';
  }
}

function tenant(ctx: SessionContext) {
  return { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role };
}

/** Same JSON the portal analytics-visuals route used to build live (now includes GA4 channels/devices). */
export async function buildPortalAnalyticsVisuals(ctx: SessionContext, projectId: string) {
  if (typeof loadAnalyticsVisualsWithBreakdowns === 'function') {
    const full = await loadAnalyticsVisualsWithBreakdowns(ctx, projectId);
    if (!full) throw new AuthError(404, 'Project not found');
    return {
      topQueries: full.topQueries,
      topPages: full.topPages,
      channels: full.channels,
      countries: full.countries,
      devices: full.devices,
      liveSourceNote: full.liveSourceNote,
    };
  }

  const dbData = await loadDbAnalyticsVisuals(ctx, projectId);
  if (!dbData) throw new AuthError(404, 'Project not found');
  const totalClicks = dbData.topQueries.reduce((s, q) => s + q.clicks, 0);
  const totalImpr = dbData.topQueries.reduce((s, q) => s + q.impressions, 0);
  return {
    topQueries: dbData.topQueries,
    topPages: dbData.topPages,
    channels: [],
    countries:
      dbData.countries.length > 0
        ? dbData.countries.map((c) => ({ country: c.code, code: c.code, clicks: c.clicks, impressions: c.impressions }))
        : [
            {
              country: dbData.project.targetCountry,
              code: dbData.project.targetCountry,
              clicks: totalClicks,
              impressions: totalImpr,
            },
          ],
    devices: [],
    liveSourceNote: 'Search Console clicks by country, last 28 days.',
  };
}

async function loadRankingsForPortal(tx: Database, projectId: string) {
  const [project] = await tx
    .select({ id: projects.id, name: projects.name, domain: projects.domain })
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) throw new AuthError(404, 'Project not found');
  const keywords = await tx
    .select({
      id: trackedKeywords.id,
      keyword: trackedKeywords.keyword,
      country: trackedKeywords.country,
      language: trackedKeywords.language,
      device: trackedKeywords.device,
      locationName: trackedKeywords.locationName,
      isPriority: trackedKeywords.isPriority,
      lastCheckedAt: trackedKeywords.lastCheckedAt,
    })
    .from(trackedKeywords)
    .where(and(eq(trackedKeywords.projectId, projectId), eq(trackedKeywords.isActive, true)))
    .orderBy(trackedKeywords.keyword);
  const history = await tx
    .select({
      trackedKeywordId: rankHistory.trackedKeywordId,
      checkedDate: rankHistory.checkedDate,
      position: rankHistory.position,
      rankingUrl: rankHistory.rankingUrl,
      serpFeaturesJson: rankHistory.serpFeaturesJson,
    })
    .from(rankHistory)
    .where(eq(rankHistory.projectId, projectId))
    .orderBy(desc(rankHistory.checkedDate))
    .limit(200);
  return { project, keywords, history };
}

/**
 * The client must never see a run in progress: the published summary always describes the
 * last completed audit, so the portal does not poll for a run that is frozen mid-way.
 */
export function freezeHealthSummary(summary: SiteHealthSummaryResponse): SiteHealthSummaryResponse {
  const done = summary.latestCompletedRun;
  return {
    ...summary,
    latestRunStatus: done
      ? {
          id: done.id,
          status: 'completed',
          errorMessage: null,
          createdAt: done.completedAt ?? new Date(0).toISOString(),
          startedAt: null,
          completedAt: done.completedAt,
        }
      : null,
  };
}

/**
 * Latest Page check batch the worker has marked finished (batch_completed_at) with at least
 * one page checked. A batch still being written is never picked, whatever the queue says.
 */
async function latestFinishedPageCheck(
  tx: Database,
  projectId: string
): Promise<{ batchId: string; pages: number; inspectedAt: string } | null> {
  const batches = await tx
    .select({
      batchId: pageInspections.batchId,
      pages: sql<number>`COUNT(*)::int`,
      ok: sql<number>`COUNT(*) FILTER (WHERE ${pageInspections.status} = 'ok')::int`,
      last: sql<string>`MAX(${pageInspections.inspectedAt})`,
    })
    .from(pageInspections)
    .where(and(eq(pageInspections.projectId, projectId), isNotNull(pageInspections.batchCompletedAt)))
    .groupBy(pageInspections.batchId)
    .orderBy(desc(sql`MAX(${pageInspections.inspectedAt})`))
    .limit(5);
  const usable = batches.find((b) => b.ok > 0);
  return usable ? { batchId: usable.batchId, pages: usable.pages, inspectedAt: new Date(usable.last).toISOString() } : null;
}

async function latestCompletedAudit(tx: Database, projectId: string) {
  const [run] = await tx
    .select({ id: auditRuns.id, completedAt: auditRuns.completedAt, pagesCrawled: auditRuns.pagesCrawled })
    .from(auditRuns)
    .where(and(eq(auditRuns.projectId, projectId), eq(auditRuns.status, 'completed')))
    .orderBy(desc(auditRuns.completedAt), desc(auditRuns.createdAt))
    .limit(1);
  return run
    ? { id: run.id, completedAt: run.completedAt ? run.completedAt.toISOString() : null, pagesCrawled: run.pagesCrawled ?? 0 }
    : null;
}

function rowToPublication(row: typeof clientPublications.$inferSelect): ClientPublication {
  return {
    id: row.id,
    projectId: row.projectId,
    publishedAt: row.publishedAt.toISOString(),
    publishedBy: row.publishedBy,
    auditRunId: row.auditRunId,
    pageCheckBatchId: row.pageCheckBatchId,
    sections: row.sections,
    snapshot: (row.snapshotJson ?? {}) as PublicationSnapshot,
  };
}

/** Newest publication for a project, or null. RLS limits clients to their own projects. */
export async function getLatestPublication(ctx: SessionContext, projectId: string): Promise<ClientPublication | null> {
  const [row] = await withTenantContext(tenant(ctx), (tx) =>
    tx
      .select()
      .from(clientPublications)
      .where(eq(clientPublications.projectId, projectId))
      .orderBy(desc(clientPublications.publishedAt))
      .limit(1)
  );
  return row ? rowToPublication(row) : null;
}

/** Project name if this user can read the project (RLS), else null. */
export async function readableProjectName(ctx: SessionContext, projectId: string): Promise<string | null> {
  const [p] = await withTenantContext(tenant(ctx), (tx) =>
    tx.select({ name: projects.name }).from(projects).where(eq(projects.id, projectId))
  );
  return p?.name ?? null;
}

/** For portal routes: the publication, or a 404 the portal shows as "not published yet". */
export async function requirePublication(ctx: SessionContext, projectId: string): Promise<ClientPublication> {
  const pub = await getLatestPublication(ctx, projectId);
  if (!pub) throw new AuthError(404, 'Not published yet');
  return pub;
}

export async function getPublicationStatus(ctx: SessionContext, projectId: string): Promise<PublicationStatus> {
  const pageCheckRunning = await isPageInspectionRunning(projectId).catch(() => false);
  const { latest, auditRun, pageCheck, auditRunning, publishedByName } = await withTenantContext(tenant(ctx), async (tx) => {
    const [project] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId));
    if (!project) throw new AuthError(404, 'Project not found');
    const [row] = await tx
      .select()
      .from(clientPublications)
      .where(eq(clientPublications.projectId, projectId))
      .orderBy(desc(clientPublications.publishedAt))
      .limit(1);
    const [running] = await tx
      .select({ id: auditRuns.id })
      .from(auditRuns)
      .where(and(eq(auditRuns.projectId, projectId), sql`${auditRuns.status} IN ('queued', 'running')`))
      .limit(1);
    let name: string | null = null;
    if (row?.publishedBy) {
      const [who] = await tx.select({ name: user.name }).from(user).where(eq(user.id, row.publishedBy)).limit(1);
      name = who?.name ?? null;
    }
    return {
      latest: row ? rowToPublication(row) : null,
      auditRun: await latestCompletedAudit(tx, projectId),
      pageCheck: await latestFinishedPageCheck(tx, projectId),
      auditRunning: Boolean(running),
      publishedByName: name,
    };
  });
  const hasUnpublishedChanges =
    !latest ||
    (auditRun?.id ?? null) !== latest.auditRunId ||
    (pageCheck?.batchId ?? null) !== latest.pageCheckBatchId ||
    Date.now() - new Date(latest.publishedAt).getTime() > 7 * 86_400_000;
  return {
    latest: latest ? { publishedAt: latest.publishedAt, publishedByName, sections: latest.sections } : null,
    available: { auditRun, pageCheck, auditRunning, pageCheckRunning },
    hasUnpublishedChanges,
  };
}

/**
 * Builds and stores a new publication from stored data only ($0, no live or paid calls).
 * Everything is built from the client's point of view.
 */
export const PUBLISH_COOLDOWN_MS = 30_000;
export const PUBLICATIONS_KEPT = 20;

export async function publishToClient(ctx: SessionContext, projectId: string): Promise<ClientPublication> {
  const pins = await withTenantContext(tenant(ctx), async (tx) => {
    const [project] = await tx
      .select({ id: projects.id, organizationId: projects.organizationId })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!project) throw new AuthError(404, 'Project not found');
    const [last] = await tx
      .select({ publishedAt: clientPublications.publishedAt })
      .from(clientPublications)
      .where(eq(clientPublications.projectId, projectId))
      .orderBy(desc(clientPublications.publishedAt))
      .limit(1);
    if (last && Date.now() - last.publishedAt.getTime() < PUBLISH_COOLDOWN_MS) {
      throw new PublishTooSoonError();
    }
    return {
      organizationId: project.organizationId,
      pageCheck: await latestFinishedPageCheck(tx, projectId),
    };
  });

  // Sequential on purpose: each loader opens its own tenant transaction.
  const overview = await loadProjectOverview(ctx, projectId, { asClient: true });
  const healthSummary = freezeHealthSummary(await loadSiteHealthSummary(ctx, projectId));
  // The pinned audit is the one the frozen summary describes, so scores and issues always match.
  const auditRunId = healthSummary.latestCompletedRun?.id ?? null;
  const cwvAndLogs = await loadCwvAndBotLogs(ctx, projectId);
  const analyticsVisuals = await buildPortalAnalyticsVisuals(ctx, projectId).catch(() => null);
  const proAnalytics = await loadProAnalytics(ctx, projectId).catch(() => null);
  const { insights, rankings } = await withTenantContext(tenant(ctx), async (tx) => ({
    insights: await loadProjectInsights(tx, projectId, { isAgency: false }),
    rankings: await loadRankingsForPortal(tx, projectId),
  }));

  const snapshot: PublicationSnapshot = JSON.parse(
    JSON.stringify({ overview, healthSummary, cwvAndLogs, analyticsVisuals, proAnalytics, insights, rankings })
  );
  const sections = ['overview', 'insights'];
  if (auditRunId) sections.push('audit');
  if ((cwvAndLogs.cwvSnapshots?.length ?? 0) > 0) sections.push('performance');
  if (pins.pageCheck) sections.push('pageCheck');
  if ((rankings.keywords?.length ?? 0) > 0) sections.push('rankings');

  const row = await withTenantContext(tenant(ctx), async (tx) => {
    const [inserted] = await tx
      .insert(clientPublications)
      .values({
        organizationId: pins.organizationId,
        projectId,
        publishedBy: ctx.user.id,
        auditRunId,
        pageCheckBatchId: pins.pageCheck?.batchId ?? null,
        sections,
        snapshotJson: snapshot,
      })
      .returning();
    // Keep the newest publications only; older frozen copies are never shown again.
    const keep = await tx
      .select({ id: clientPublications.id })
      .from(clientPublications)
      .where(eq(clientPublications.projectId, projectId))
      .orderBy(desc(clientPublications.publishedAt))
      .limit(PUBLICATIONS_KEPT);
    await tx.delete(clientPublications).where(
      and(
        eq(clientPublications.projectId, projectId),
        notInArray(
          clientPublications.id,
          keep.map((k) => k.id)
        ),
        lt(clientPublications.publishedAt, inserted!.publishedAt)
      )
    );
    return inserted!;
  });
  return rowToPublication(row);
}

export interface PortalPageCheckRow {
  id: string;
  url: string;
  status: string;
  errorMessage: string | null;
  score: number | null;
  categoryScoresJson: unknown;
  issuesJson: unknown;
  metricsJson: unknown;
  screenshotMobile: string | null;
  screenshotDesktop: string | null;
  aiReviewJson: unknown;
  inspectedAt: string;
}

/** AI review as a client may see it: findings and suggestions, never cost or model. */
function clientAiReview(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { status?: string; review?: unknown };
  return r.status === 'ok' && r.review ? { status: 'ok', review: r.review } : null;
}

/** Page check rows of the published batch, client-safe. */
export async function loadPublishedPageCheck(ctx: SessionContext, pub: ClientPublication): Promise<PortalPageCheckRow[]> {
  if (!pub.pageCheckBatchId) return [];
  const rows = await withTenantContext(tenant(ctx), (tx) =>
    tx
      .select()
      .from(pageInspections)
      .where(and(eq(pageInspections.projectId, pub.projectId), eq(pageInspections.batchId, pub.pageCheckBatchId!)))
      .orderBy(pageInspections.inspectedAt)
  );
  return rows.map((r) => ({
    id: r.id,
    url: r.url,
    status: r.status,
    errorMessage: r.status === 'error' ? 'This page could not be checked.' : null,
    score: r.score,
    categoryScoresJson: r.categoryScoresJson,
    issuesJson: r.issuesJson,
    metricsJson: r.metricsJson,
    screenshotMobile: r.screenshotMobile,
    screenshotDesktop: r.screenshotDesktop,
    aiReviewJson: clientAiReview(r.aiReviewJson),
    inspectedAt: r.inspectedAt.toISOString(),
  }));
}
