import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import {
  closeDbPools,
  decryptSecret,
  getAdminDb,
  type Database,
} from '@seo/db';
import {
  agencyIntegrations,
  clientReports,
  apiUsageLedger,
  bingBacklinkSnapshots,
  ga4DailyMetrics,
  globalDomainCache,
  gscDailyMetrics,
  gscSiteDaily,
  gscDimensionDaily,
  projectAutomations,
  projectCompetitors,
  projectIntegrations,
  projects,
  seoDriftBaselines,
  seoTasks,
  sitemapWatchSnapshots,
} from '@seo/db/schema';
import {
  captureSeoContract,
  diffSeoContracts,
  domainCacheHash,
  fetchAndDiffSitemap,
  fetchBingLinkCounts,
  fetchGa4OrganicMetrics,
  fetchGscSearchAnalytics,
  fetchGscSiteDaily,
  fetchGscDimensionDaily,
  fetchOpenPageRankBulk,
  normalizeDomain,
  resolveProjectCredential,
  type SeoContract,
} from '@seo/providers';
import {
  SyncJobPayloadSchema,
  type ReportJobPayload,
  type SyncJobPayload,
} from '../queues.js';
import { previousWeekRange, sendCriticalDriftAlert } from '../digest-delivery.js';

export interface SyncWorkerDeps {
  /** Enqueues a report-queue job (Monday digest). Injected so tests need no Redis. */
  enqueueReport?: (payload: ReportJobPayload) => Promise<unknown>;
}
import {
  buildDecayTaskCopy,
  DECAY_DEFAULTS,
  dedupeDecayCandidates,
  detectDecayingPages,
  type PageClickWindow,
} from '../decay-detection.js';

/**
 * M9 nightly content-decay autopilot: compares GSC page clicks over the latest
 * 28 days against the prior 28 days (anchored on the newest synced GSC date,
 * since GSC lags ~3 days) and creates deduped `content_decay` draft tasks.
 * Returns the number of tasks created.
 */
export async function createDecayTasksForProject(
  db: Database,
  project: { id: string; organizationId: string },
  now: Date = new Date()
): Promise<number> {
  const [anchorRow] = await db
    .select({ maxDate: sql<string | null>`MAX(${gscDailyMetrics.metricDate})` })
    .from(gscDailyMetrics)
    .where(eq(gscDailyMetrics.projectId, project.id));
  if (!anchorRow?.maxDate) return 0;
  const anchor = sql`${anchorRow.maxDate}::date`;

  const rows = await db
    .select({
      page: gscDailyMetrics.page,
      recentClicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}) FILTER (WHERE ${gscDailyMetrics.metricDate} > ${anchor} - 28), 0)::int`,
      priorClicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}) FILTER (WHERE ${gscDailyMetrics.metricDate} <= ${anchor} - 28), 0)::int`,
    })
    .from(gscDailyMetrics)
    .where(
      and(
        eq(gscDailyMetrics.projectId, project.id),
        sql`${gscDailyMetrics.metricDate} > ${anchor} - 56`
      )
    )
    .groupBy(gscDailyMetrics.page);

  const candidates = detectDecayingPages(
    rows.map((r): PageClickWindow => ({
      page: r.page,
      recentClicks: Number(r.recentClicks),
      priorClicks: Number(r.priorClicks),
    }))
  );
  if (candidates.length === 0) return 0;

  const since = new Date(now.getTime() - DECAY_DEFAULTS.dedupeDays * 24 * 60 * 60 * 1000);
  const existing = await db
    .select({ targetUrl: seoTasks.targetUrl, createdAt: seoTasks.createdAt })
    .from(seoTasks)
    .where(
      and(
        eq(seoTasks.projectId, project.id),
        eq(seoTasks.source, 'content_decay'),
        sql`${seoTasks.createdAt} >= ${since.toISOString()}`
      )
    );

  const fresh = dedupeDecayCandidates(candidates, existing, now);
  for (const c of fresh) {
    const copy = buildDecayTaskCopy(c);
    await db.insert(seoTasks).values({
      organizationId: project.organizationId,
      projectId: project.id,
      title: copy.title,
      description: copy.description,
      category: 'content',
      priority: c.dropPct >= 0.5 ? 'high' : 'medium',
      status: 'todo',
      effort: 'medium',
      source: 'content_decay',
      targetUrl: c.page,
      weekBucket: 'next_week',
      // Draft: agency reviews before it is shown in the client portal.
      clientVisible: false,
    });
  }
  return fresh.length;
}

function isoDateDaysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function buildDateChunks(backfillDays: number, chunkDays = 14): Array<{ startDate: string; endDate: string }> {
  // Include Search Console's fresh (not yet final) days, as its own reports do;
  // the nightly re-sync of the last few days replaces them with final numbers.
  const endOffset = 0;
  const startOffset = backfillDays + endOffset;
  const chunks: Array<{ startDate: string; endDate: string }> = [];

  let cursor = startOffset;
  while (cursor > endOffset) {
    const chunkEnd = Math.max(endOffset, cursor - chunkDays + 1);
    chunks.push({
      startDate: isoDateDaysAgo(cursor),
      endDate: isoDateDaysAgo(chunkEnd),
    });
    cursor = chunkEnd - 1;
  }
  return chunks;
}

export interface SyncWorkerResult {
  gscRowsUpserted: number;
  ga4RowsUpserted: number;
  bingSnapshotsUpserted: number;
  openPageRankDomainsUpdated: number;
}

async function syncSingleProject(
  db: Database,
  projectId: string,
  backfillDays = 4,
  userId?: string
): Promise<Omit<SyncWorkerResult, 'openPageRankDomainsUpdated'>> {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));

  if (!project || !project.isActive) {
    return { gscRowsUpserted: 0, ga4RowsUpserted: 0, bingSnapshotsUpserted: 0 };
  }

  const integrations = await db
    .select()
    .from(projectIntegrations)
    .where(eq(projectIntegrations.projectId, project.id));

  let gscRowsUpserted = 0;
  let ga4RowsUpserted = 0;
  let bingSnapshotsUpserted = 0;

  // 1. Google Search Console ($0)
  const gscCred = project.gscPropertyUri
    ? await resolveProjectCredential(project.id, 'google_gsc', {
        db,
        preloadedProject: project,
        preloadedProjectIntegrations: integrations,
      }).catch(() => null)
    : null;

  if (gscCred && gscCred.authType !== 'api_key' && project.gscPropertyUri) {
    try {
      const chunks = buildDateChunks(backfillDays, 14);
      for (const chunk of chunks) {
        const rows = await fetchGscSearchAnalytics({
          gscPropertyUri: project.gscPropertyUri,
          accessToken: gscCred.accessToken,
          startDate: chunk.startDate,
          endDate: chunk.endDate,
        });

        for (let i = 0; i < rows.length; i += 500) {
          const batch = rows.slice(i, i + 500);
          if (batch.length === 0) continue;
          await db
            .insert(gscDailyMetrics)
            .values(
              batch.map((r) => ({
                organizationId: project.organizationId,
                projectId: project.id,
                metricDate: r.metricDate,
                query: r.query,
                page: r.page,
                clicks: r.clicks,
                impressions: r.impressions,
                ctr: r.ctr,
                avgPosition: r.avgPosition,
              }))
            )
            .onConflictDoUpdate({
              target: [
                gscDailyMetrics.projectId,
                gscDailyMetrics.metricDate,
                gscDailyMetrics.query,
                gscDailyMetrics.page,
              ],
              set: {
                clicks: sql`excluded.clicks`,
                impressions: sql`excluded.impressions`,
                ctr: sql`excluded.ctr`,
                avgPosition: sql`excluded.avg_position`,
              },
            });
          gscRowsUpserted += batch.length;
        }

        // Property totals (include anonymised queries) for KPIs, trends and countries.
        const siteRows = await fetchGscSiteDaily({
          gscPropertyUri: project.gscPropertyUri,
          accessToken: gscCred.accessToken,
          startDate: chunk.startDate,
          endDate: chunk.endDate,
        });
        for (let i = 0; i < siteRows.length; i += 500) {
          const batch = siteRows.slice(i, i + 500);
          if (batch.length === 0) continue;
          await db
            .insert(gscSiteDaily)
            .values(
              batch.map((r) => ({
                organizationId: project.organizationId,
                projectId: project.id,
                metricDate: r.metricDate,
                country: r.country,
                clicks: r.clicks,
                impressions: r.impressions,
                ctr: r.ctr,
                avgPosition: r.avgPosition,
              }))
            )
            .onConflictDoUpdate({
              target: [gscSiteDaily.projectId, gscSiteDaily.metricDate, gscSiteDaily.country],
              set: {
                clicks: sql`excluded.clicks`,
                impressions: sql`excluded.impressions`,
                ctr: sql`excluded.ctr`,
                avgPosition: sql`excluded.avg_position`,
              },
            });
        }

        // Query and page totals exactly as the Search Console Queries/Pages tables show them.
        const dimRows = await fetchGscDimensionDaily({
          gscPropertyUri: project.gscPropertyUri,
          accessToken: gscCred.accessToken,
          startDate: chunk.startDate,
          endDate: chunk.endDate,
        });
        for (let i = 0; i < dimRows.length; i += 500) {
          const batch = dimRows.slice(i, i + 500);
          if (batch.length === 0) continue;
          await db
            .insert(gscDimensionDaily)
            .values(
              batch.map((r) => ({
                organizationId: project.organizationId,
                projectId: project.id,
                metricDate: r.metricDate,
                dimension: r.dimension,
                dimensionValue: r.dimensionValue,
                clicks: r.clicks,
                impressions: r.impressions,
                ctr: r.ctr,
                avgPosition: r.avgPosition,
              }))
            )
            .onConflictDoUpdate({
              target: [
                gscDimensionDaily.projectId,
                gscDimensionDaily.dimension,
                gscDimensionDaily.metricDate,
                gscDimensionDaily.dimensionValue,
              ],
              set: {
                clicks: sql`excluded.clicks`,
                impressions: sql`excluded.impressions`,
                ctr: sql`excluded.ctr`,
                avgPosition: sql`excluded.avg_position`,
              },
            });
        }
      }

      if (gscCred.source === 'project' && gscCred.integrationId) {
        await db
          .update(projectIntegrations)
          .set({ status: 'connected', lastSyncedAt: new Date(), lastError: null })
          .where(eq(projectIntegrations.id, gscCred.integrationId));
      } else if (gscCred.source === 'agency' && gscCred.agencyIntegrationId) {
        await db
          .update(agencyIntegrations)
          .set({ status: 'connected', lastVerifiedAt: new Date(), updatedAt: new Date() })
          .where(eq(agencyIntegrations.id, gscCred.agencyIntegrationId));
      }

      await db.insert(apiUsageLedger).values({
        organizationId: project.organizationId,
        projectId: project.id,
        userId: userId ?? null,
        provider: 'gsc',
        endpoint: 'searchAnalytics.query',
        queueMode: 'local',
        estimatedCostMicroUsd: 0,
        cacheHit: false,
        metadataJson: { rowsSynced: gscRowsUpserted, backfillDays, credentialSource: gscCred.source },
      });
    } catch (err) {
      if (gscCred.source === 'project' && gscCred.integrationId) {
        await db
          .update(projectIntegrations)
          .set({
            status: 'error',
            lastError: err instanceof Error ? err.message.slice(0, 500) : 'GSC sync error',
          })
          .where(eq(projectIntegrations.id, gscCred.integrationId));
      }
    }
  }

  // 2. Google Analytics 4 ($0)
  const ga4Cred = project.ga4PropertyId
    ? await resolveProjectCredential(project.id, 'google_ga4', {
        db,
        preloadedProject: project,
        preloadedProjectIntegrations: integrations,
      }).catch(() => null)
    : null;

  if (ga4Cred && ga4Cred.authType !== 'api_key' && project.ga4PropertyId) {
    try {
      const ga4Rows = await fetchGa4OrganicMetrics({
        ga4PropertyId: project.ga4PropertyId,
        accessToken: ga4Cred.accessToken,
        // Relative dates resolve in the GA4 property's own time zone, like the GA4 UI.
        startDate: `${backfillDays + 1}daysAgo`,
        endDate: 'yesterday',
      });

      for (const r of ga4Rows) {
        await db
          .insert(ga4DailyMetrics)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            metricDate: r.metricDate,
            organicSessions: r.organicSessions,
            engagedSessions: r.engagedSessions,
            conversions: r.conversions,
            avgEngagementSeconds: r.avgEngagementSeconds,
          })
          .onConflictDoUpdate({
            target: [ga4DailyMetrics.projectId, ga4DailyMetrics.metricDate],
            set: {
              organicSessions: sql`excluded.organic_sessions`,
              engagedSessions: sql`excluded.engaged_sessions`,
              conversions: sql`excluded.conversions`,
              avgEngagementSeconds: sql`excluded.avg_engagement_seconds`,
            },
          });
        ga4RowsUpserted += 1;
      }

      if (ga4Cred.source === 'project' && ga4Cred.integrationId) {
        await db
          .update(projectIntegrations)
          .set({ status: 'connected', lastSyncedAt: new Date(), lastError: null })
          .where(eq(projectIntegrations.id, ga4Cred.integrationId));
      } else if (ga4Cred.source === 'agency' && ga4Cred.agencyIntegrationId) {
        await db
          .update(agencyIntegrations)
          .set({ status: 'connected', lastVerifiedAt: new Date(), updatedAt: new Date() })
          .where(eq(agencyIntegrations.id, ga4Cred.agencyIntegrationId));
      }

      await db.insert(apiUsageLedger).values({
        organizationId: project.organizationId,
        projectId: project.id,
        userId: userId ?? null,
        provider: 'ga4',
        endpoint: 'analyticsdata:runReport',
        queueMode: 'local',
        estimatedCostMicroUsd: 0,
        cacheHit: false,
        metadataJson: { rowsSynced: ga4RowsUpserted, credentialSource: ga4Cred.source },
      });
    } catch (err) {
      if (ga4Cred.source === 'project' && ga4Cred.integrationId) {
        await db
          .update(projectIntegrations)
          .set({
            status: 'error',
            lastError: err instanceof Error ? err.message.slice(0, 500) : 'GA4 sync error',
          })
          .where(eq(projectIntegrations.id, ga4Cred.integrationId));
      }
    }
  }

  // 3. Bing Webmaster Backlinks ($0)
  const bingCred = project.bingSiteUrl
    ? await resolveProjectCredential(project.id, 'bing_webmaster', {
        db,
        preloadedProject: project,
        preloadedProjectIntegrations: integrations,
      }).catch(() => null)
    : null;

  if (bingCred && bingCred.authType === 'api_key' && project.bingSiteUrl) {
    try {
      const bingData = await fetchBingLinkCounts({
        bingSiteUrl: project.bingSiteUrl,
        credential: bingCred.apiKey,
        authMode: 'apikey',
      });

      const today = isoDateDaysAgo(0);
      await db
        .insert(bingBacklinkSnapshots)
        .values({
          organizationId: project.organizationId,
          projectId: project.id,
          snapshotDate: today,
          referringDomainsCount: bingData.referringDomainsCount,
          totalLinksCount: bingData.totalLinksCount,
          topReferrersJson: bingData.topReferrers,
        })
        .onConflictDoUpdate({
          target: [bingBacklinkSnapshots.projectId, bingBacklinkSnapshots.snapshotDate],
          set: {
            referringDomainsCount: sql`excluded.referring_domains_count`,
            totalLinksCount: sql`excluded.total_links_count`,
            topReferrersJson: sql`excluded.top_referrers_json`,
          },
        });
      bingSnapshotsUpserted = 1;

      if (bingCred.source === 'project' && bingCred.integrationId) {
        await db
          .update(projectIntegrations)
          .set({ status: 'connected', lastSyncedAt: new Date(), lastError: null })
          .where(eq(projectIntegrations.id, bingCred.integrationId));
      } else if (bingCred.source === 'agency' && bingCred.agencyIntegrationId) {
        await db
          .update(agencyIntegrations)
          .set({ status: 'connected', lastVerifiedAt: new Date(), updatedAt: new Date() })
          .where(eq(agencyIntegrations.id, bingCred.agencyIntegrationId));
      }

      await db.insert(apiUsageLedger).values({
        organizationId: project.organizationId,
        projectId: project.id,
        userId: userId ?? null,
        provider: 'bing',
        endpoint: 'GetLinkCounts',
        queueMode: 'local',
        estimatedCostMicroUsd: 0,
        cacheHit: false,
      });
    } catch (err) {
      if (bingCred.source === 'project' && bingCred.integrationId) {
        await db
          .update(projectIntegrations)
          .set({
            status: 'error',
            lastError: err instanceof Error ? err.message.slice(0, 500) : 'Bing sync error',
          })
          .where(eq(projectIntegrations.id, bingCred.integrationId));
      }
    }
  }

  return { gscRowsUpserted, ga4RowsUpserted, bingSnapshotsUpserted };
}

async function syncOpenPageRankDomains(
  db: Database,
  projectId?: string,
  organizationId?: string
): Promise<number> {
  const projectRows = await db
    .select({
      id: projects.id,
      organizationId: projects.organizationId,
      normalizedDomain: projects.normalizedDomain,
      targetCountry: projects.targetCountry,
    })
    .from(projects)
    .where(
      projectId
        ? and(eq(projects.id, projectId), eq(projects.isActive, true))
        : eq(projects.isActive, true)
    );

  if (projectRows.length === 0) return 0;

  const projectIds = projectRows.map((p) => p.id);
  const compRows = await db
    .select({
      projectId: projectCompetitors.projectId,
      normalizedDomain: projectCompetitors.normalizedDomain,
    })
    .from(projectCompetitors)
    .where(
      and(
        inArray(projectCompetitors.projectId, projectIds),
        eq(projectCompetitors.isActive, true)
      )
    );

  const projectCountryById = new Map(
    projectRows.map((p) => [p.id, (p.targetCountry || 'US').toUpperCase()])
  );
  const domainCountryPairs = new Map<string, { domain: string; country: string }>();
  for (const p of projectRows) {
    const cc = (p.targetCountry || 'US').toUpperCase();
    domainCountryPairs.set(`${p.normalizedDomain}:${cc}`, {
      domain: p.normalizedDomain,
      country: cc,
    });
  }
  for (const c of compRows) {
    const cc = projectCountryById.get(c.projectId) ?? 'US';
    domainCountryPairs.set(`${c.normalizedDomain}:${cc}`, {
      domain: c.normalizedDomain,
      country: cc,
    });
  }

  const domains = Array.from(
    new Set(Array.from(domainCountryPairs.values()).map((entry) => entry.domain))
  );

  if (domains.length === 0) return 0;
  if (
    process.env.MOCK_FREE_PROVIDERS !== 'true' &&
    !process.env.OPENPAGERANK_API_KEY?.trim()
  ) {
    return 0;
  }

  const oprItems = await fetchOpenPageRankBulk(domains);
  const oprByDomain = new Map(
    oprItems.map((item) => [normalizeDomain(item.domain), item])
  );
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  for (const { domain: norm, country } of domainCountryPairs.values()) {
    const item = oprByDomain.get(norm);
    if (!item) continue;
    const hash = domainCacheHash(norm, country);
    await db
      .insert(globalDomainCache)
      .values({
        domainHash: hash,
        normalizedDomain: norm,
        country,
        openPageRank:
          item.open_page_rank !== null ? item.open_page_rank.toFixed(2) : null,
        oprRankInteger: item.rank ?? null,
        oprHistoryJson: item.history ?? [],
        referringDomainsCount: item.referring_domains ?? null,
        rawPayloadJson: { openPageRank: item },
        provider: 'openpagerank',
        fetchedAt: new Date(),
        expiresAt,
      })
      .onConflictDoUpdate({
        target: globalDomainCache.domainHash,
        set: {
          openPageRank: sql`excluded.open_page_rank`,
          oprRankInteger: sql`excluded.opr_rank_integer`,
          oprHistoryJson: sql`excluded.opr_history_json`,
          referringDomainsCount: sql`COALESCE(excluded.referring_domains_count, ${globalDomainCache.referringDomainsCount})`,
          rawPayloadJson: sql`COALESCE(${globalDomainCache.rawPayloadJson}, '{}'::jsonb) || excluded.raw_payload_json`,
          fetchedAt: sql`excluded.fetched_at`,
          expiresAt: sql`excluded.expires_at`,
        },
      });
  }

  const ledgerOrgId = organizationId ?? projectRows[0]?.organizationId;
  if (ledgerOrgId) {
    await db.insert(apiUsageLedger).values({
      organizationId: ledgerOrgId,
      projectId: projectId ?? null,
      provider: 'openpagerank',
      endpoint: '/v1/domains/bulk',
      queueMode: 'local',
      estimatedCostMicroUsd: 0,
      cacheHit: false,
      metadataJson: { domainsCount: oprItems.length },
    });
  }

  return oprItems.length;
}

export async function processSyncJob(
  rawPayload: unknown,
  db: Database = getAdminDb(),
  deps: SyncWorkerDeps = {}
): Promise<SyncWorkerResult> {
  const payload: SyncJobPayload = SyncJobPayloadSchema.parse(rawPayload);

  if (payload.type === 'monday-digest') {
    // M9: Monday 08:00 UTC — draft a weekly report per opted-in project and queue
    // PDF generation; the report worker then delivers it (webhook + email).
    const { periodStart, periodEnd } = previousWeekRange();
    const rows = await db
      .select({ id: projects.id, organizationId: projects.organizationId })
      .from(projectAutomations)
      .innerJoin(projects, eq(projects.id, projectAutomations.projectId))
      .where(and(eq(projects.isActive, true), eq(projectAutomations.enableMondayDigest, true)));

    let queued = 0;
    for (const proj of rows) {
      // Idempotent: one weekly digest report per project per period.
      const [existing] = await db
        .select({ id: clientReports.id })
        .from(clientReports)
        .where(
          and(
            eq(clientReports.projectId, proj.id),
            eq(clientReports.reportType, 'weekly'),
            eq(clientReports.periodEnd, periodEnd)
          )
        )
        .limit(1);
      if (existing) continue;

      const [draft] = await db
        .insert(clientReports)
        .values({
          organizationId: proj.organizationId,
          projectId: proj.id,
          reportType: 'weekly',
          title: `Weekly SEO Progress Report (${periodStart} to ${periodEnd})`,
          periodStart,
          periodEnd,
          aiExecutiveSummary: 'Generating executive narrative and PDF snapshot...',
          metricsSnapshotJson: {},
          publishedToClient: false,
        })
        .returning({ id: clientReports.id });
      if (!draft) continue;

      if (!deps.enqueueReport) {
        throw new Error('monday-digest requires an enqueueReport dependency');
      }
      await deps.enqueueReport({
        reportId: draft.id,
        projectId: proj.id,
        organizationId: proj.organizationId,
        reportType: 'weekly',
        periodStart,
        periodEnd,
        regenerateNarrative: true,
        deliverDigest: true,
      });
      queued += 1;
      await db
        .update(projectAutomations)
        .set({ lastRunAt: new Date(), lastStatus: `digest queued (${periodEnd})`, updatedAt: new Date() })
        .where(eq(projectAutomations.projectId, proj.id));
    }
    console.info(`[sync-worker] monday-digest queued ${queued} report(s)`);
    return {
      gscRowsUpserted: 0,
      ga4RowsUpserted: 0,
      bingSnapshotsUpserted: 0,
      openPageRankDomainsUpdated: 0,
    };
  }

  if (payload.type === 'sync-project-all') {
    const projectRes = await syncSingleProject(
      db,
      payload.projectId,
      payload.backfillDays,
      payload.userId
    );
    // Authority scores are optional: an OpenPageRank outage (e.g. IP not whitelisted)
    // must not fail or retry the Search Console / GA4 / Bing sync that already succeeded.
    let oprCount = 0;
    try {
      oprCount = await syncOpenPageRankDomains(db, payload.projectId, payload.organizationId);
    } catch (err) {
      console.warn(
        `[sync-worker] OpenPageRank skipped: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`
      );
    }
    return {
      ...projectRes,
      openPageRankDomainsUpdated: oprCount,
    };
  }

  if (payload.type === 'sync-openpagerank') {
    const oprCount = await syncOpenPageRankDomains(
      db,
      payload.projectId,
      payload.organizationId
    );
    return {
      gscRowsUpserted: 0,
      ga4RowsUpserted: 0,
      bingSnapshotsUpserted: 0,
      openPageRankDomainsUpdated: oprCount,
    };
  }

  if (payload.type === 'autopilot-weekly') {
    const rows = await db
      .select({
        automation: projectAutomations,
        project: {
          id: projects.id,
          organizationId: projects.organizationId,
          normalizedDomain: projects.normalizedDomain,
          isActive: projects.isActive,
        },
      })
      .from(projectAutomations)
      .innerJoin(projects, eq(projects.id, projectAutomations.projectId))
      .where(
        and(
          eq(projects.isActive, true),
          or(
            eq(projectAutomations.enableSitemapWatcher, true),
            eq(projectAutomations.enableWeeklyDriftGuard, true)
          )
        )
      );

    for (const { automation, project } of rows) {
      let sitemapSummary = 'skipped';
      if (automation.enableSitemapWatcher) {
        try {
          const targetUrl =
            automation.sitemapUrl ||
            `https://${project.normalizedDomain}/sitemap.xml`;
          const [latestSnap] = await db
            .select({ urlsJson: sitemapWatchSnapshots.urlsJson })
            .from(sitemapWatchSnapshots)
            .where(eq(sitemapWatchSnapshots.projectId, project.id))
            .orderBy(desc(sitemapWatchSnapshots.checkedAt))
            .limit(1);
          const prevUrls = Array.isArray(latestSnap?.urlsJson)
            ? (latestSnap.urlsJson as string[])
            : [];
          const diff = await fetchAndDiffSitemap({
            sitemapUrl: targetUrl,
            previousUrls: prevUrls,
          });
          await db.insert(sitemapWatchSnapshots).values({
            organizationId: project.organizationId,
            projectId: project.id,
            sitemapUrl: diff.sitemapUrl,
            totalUrls: diff.totalUrls,
            urlsJson: diff.urls,
            addedUrlsJson: diff.addedUrls,
            removedUrlsJson: diff.removedUrls,
            brokenSampleJson: diff.brokenSample,
            checkedAt: new Date(),
          });
          sitemapSummary = `urls=${diff.totalUrls}, broken=${diff.brokenSample.length}/${diff.checkedSampleSize}`;
        } catch {
          sitemapSummary = 'sitemap_err';
        }
      }

      let driftCount = 0;
      const criticalFindings: Array<{ url: string; messages: string[] }> = [];
      if (automation.enableWeeklyDriftGuard) {
        const baselines = await db
          .select()
          .from(seoDriftBaselines)
          .where(eq(seoDriftBaselines.projectId, project.id));
        for (const b of baselines.slice(0, 10)) {
          const captured = await captureSeoContract(b.targetUrl).catch(() => null);
          if (!captured || !captured.reachable) continue;
          const findings = diffSeoContracts(
            b.baselineJson as SeoContract,
            captured.contract
          );
          if (findings.length > 0) driftCount += 1;
          const critical = findings.filter((f) => f.severity === 'critical');
          if (critical.length > 0) {
            criticalFindings.push({ url: b.targetUrl, messages: critical.map((f) => f.message) });
          }
          await db
            .update(seoDriftBaselines)
            .set({
              latestJson: captured.contract,
              driftDetected: findings.length > 0,
              driftSummaryJson: findings,
              lastCheckedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(seoDriftBaselines.id, b.id));
        }
      }

      if (criticalFindings.length > 0) {
        try {
          const [meta] = await db
            .select({ name: projects.name })
            .from(projects)
            .where(eq(projects.id, project.id));
          await sendCriticalDriftAlert(db, {
            projectId: project.id,
            organizationId: project.organizationId,
            projectName: meta?.name ?? project.normalizedDomain,
            domain: project.normalizedDomain,
            findings: criticalFindings,
          });
        } catch (err) {
          console.error('[sync-worker] critical drift alert failed', project.id, err);
        }
      }

      await db
        .update(projectAutomations)
        .set({
          lastRunAt: new Date(),
          lastStatus: `weekly (${sitemapSummary}, drift=${driftCount}, critical=${criticalFindings.length})`,
          updatedAt: new Date(),
        })
        .where(eq(projectAutomations.id, automation.id));
    }

    return {
      gscRowsUpserted: 0,
      ga4RowsUpserted: 0,
      bingSnapshotsUpserted: 0,
      openPageRankDomainsUpdated: 0,
    };
  }

  // sync-nightly-all
  const activeProjects = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.isActive, true));

  let totalGsc = 0;
  let totalGa4 = 0;
  let totalBing = 0;

  for (const proj of activeProjects) {
    const res = await syncSingleProject(db, proj.id, 4);
    totalGsc += res.gscRowsUpserted;
    totalGa4 += res.ga4RowsUpserted;
    totalBing += res.bingSnapshotsUpserted;
  }

  // M9: auto-create deduped content_decay draft tasks after the nightly sync.
  const decayProjects = await db
    .select({ id: projects.id, organizationId: projects.organizationId })
    .from(projectAutomations)
    .innerJoin(projects, eq(projects.id, projectAutomations.projectId))
    .where(and(eq(projects.isActive, true), eq(projectAutomations.enableDecayAutoTasks, true)));
  for (const proj of decayProjects) {
    try {
      const created = await createDecayTasksForProject(db, proj);
      if (created > 0) {
        await db
          .update(projectAutomations)
          .set({
            lastRunAt: new Date(),
            lastStatus: `nightly (decay_tasks=${created})`,
            updatedAt: new Date(),
          })
          .where(eq(projectAutomations.projectId, proj.id));
      }
    } catch (err) {
      console.error('[sync-worker] decay autopilot failed', proj.id, err);
    }
  }

  return {
    gscRowsUpserted: totalGsc,
    ga4RowsUpserted: totalGa4,
    bingSnapshotsUpserted: totalBing,
    openPageRankDomainsUpdated: 0,
  };
}

export { closeDbPools };
