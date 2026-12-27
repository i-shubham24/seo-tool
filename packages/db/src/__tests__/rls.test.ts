import { config } from 'dotenv';
import { resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  agencyIntegrations,
  apiUsageLedger,
  backlinkOutreachProspects,
  botLogAnalyses,
  bulkCwvSnapshots,
  clientReports,
  competitorPageWatches,
  geoPromptMonitors,
  geoPromptRuns,
  globalKeywordCache,
  growthPlaybookArtifacts,
  keywordClusters,
  organizationAlertSettings,
  cmsPublishLog,
  projectCmsConnections,
  projectIntegrations,
  projects,
  securityAuditIssues,
  securityAuditRuns,
  securityChecklistItems,
  securityPublications,
  securityRepoConnections,
  trackedKeywords,
  vGscDecliningPages,
  vGscKeywordCannibalization,
} from '../schema.js';
import { closeDbPools, withTenantContext } from '../tenant.js';

config({ path: resolve(process.cwd(), '../../.env') });

const ORG_A = 'org-a';
const ORG_B = 'org-b';
const USER_VIEWER = 'user-client-viewer';
const USER_ANALYST = 'user-analyst';
const PROJECT_A1 = '11111111-1111-4111-8111-111111111111';
const PROJECT_A2 = '22222222-2222-4222-8222-222222222222';
const PROJECT_B1 = '33333333-3333-4333-8333-333333333333';

describe('PostgreSQL 16 Row-Level Security (seo_app_user)', () => {
  afterAll(async () => {
    await closeDbPools();
  });

  it('connects strictly as restricted seo_app_user (NOBYPASSRLS)', async () => {
    const roleName = await withTenantContext(
      { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
      async (tx) => {
        const res = await tx.execute(sql`SELECT current_user AS role_name`);
        return (res.rows[0] as { role_name: string }).role_name;
      }
    );
    expect(roleName).toBe('seo_app_user');
  });

  it('1. client_viewer reads Project A1 only, sees 0 rows for Project A2/Org B, integrations, ledger, and unpublished reports', async () => {
    const result = await withTenantContext(
      { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
      async (tx) => {
        const visibleProjects = await tx.select().from(projects);
        const integrations = await tx.select().from(projectIntegrations);
        const ledger = await tx.select().from(apiUsageLedger);
        const reports = await tx.select().from(clientReports);
        return { visibleProjects, integrations, ledger, reports };
      }
    );

    expect(result.visibleProjects.map((p) => p.id)).toEqual([PROJECT_A1]);
    expect(result.visibleProjects.some((p) => p.id === PROJECT_A2)).toBe(false);
    expect(result.visibleProjects.some((p) => p.id === PROJECT_B1)).toBe(false);

    expect(result.integrations).toHaveLength(0);
    expect(result.ledger).toHaveLength(0);

    // Only the published report is visible; draft report is hidden by RLS
    expect(result.reports).toHaveLength(1);
    expect(result.reports[0]?.publishedToClient).toBe(true);
  });

  it('2. client_viewer receives PostgreSQL RLS permission error on INSERT/UPDATE on projects or tracked_keywords', async () => {
    await expect(
      withTenantContext(
        { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
        async (tx) => {
          await tx.insert(projects).values({
            organizationId: ORG_A,
            name: 'Unauthorized Project',
            domain: 'https://unauth.example.com',
            normalizedDomain: 'unauth.example.com',
          });
        }
      )
    ).rejects.toThrow(/row-level security/i);

    await expect(
      withTenantContext(
        { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
        async (tx) => {
          await tx.insert(trackedKeywords).values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            keyword: 'unauthorized keyword',
            normalizedKeyword: 'unauthorized keyword',
          });
        }
      )
    ).rejects.toThrow(/row-level security/i);

    const updatedRows = await withTenantContext(
      { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
      async (tx) => {
        return tx
          .update(projects)
          .set({ name: 'Hacked Name' })
          .where(eq(projects.id, PROJECT_A1))
          .returning();
      }
    );
    expect(updatedRows).toHaveLength(0);
  });

  it('3. v_gsc_keyword_cannibalization and v_gsc_declining_pages enforce security_invoker=true and isolate Org A vs Org B', async () => {
    const orgAViews = await withTenantContext(
      { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
      async (tx) => {
        const cannibalization = await tx.select().from(vGscKeywordCannibalization);
        const declining = await tx.select().from(vGscDecliningPages);
        return { cannibalization, declining };
      }
    );

    expect(orgAViews.cannibalization.length).toBeGreaterThanOrEqual(1);
    expect(orgAViews.cannibalization.every((r) => r.organizationId === ORG_A)).toBe(true);

    expect(orgAViews.declining.length).toBeGreaterThanOrEqual(1);
    expect(orgAViews.declining.every((r) => r.organizationId === ORG_A)).toBe(true);

    const orgBViews = await withTenantContext(
      { orgId: ORG_B, userId: 'user-org-b-analyst', role: 'agency_analyst' },
      async (tx) => {
        const cannibalization = await tx.select().from(vGscKeywordCannibalization);
        const declining = await tx.select().from(vGscDecliningPages);
        return { cannibalization, declining };
      }
    );

    expect(orgBViews.cannibalization.length).toBeGreaterThanOrEqual(1);
    expect(orgBViews.cannibalization.every((r) => r.organizationId === ORG_B)).toBe(true);

    expect(orgBViews.declining.length).toBeGreaterThanOrEqual(1);
    expect(orgBViews.declining.every((r) => r.organizationId === ORG_B)).toBe(true);
  });

  it('4. Zone B (global_keyword_cache) is readable across both Org A and Org B contexts', async () => {
    const orgACache = await withTenantContext(
      { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
      async (tx) => tx.select().from(globalKeywordCache)
    );
    const orgBCache = await withTenantContext(
      { orgId: ORG_B, userId: 'user-org-b-viewer', role: 'client_viewer' },
      async (tx) => tx.select().from(globalKeywordCache)
    );

    expect(orgACache.length).toBeGreaterThanOrEqual(1);
    expect(orgBCache.length).toBeGreaterThanOrEqual(1);
    expect(orgACache[0]?.keyword).toBe('seo agency platform');
    expect(orgBCache[0]?.keyword).toBe('seo agency platform');
  });

  it('5. agency_integrations RLS: 0 rows for clients, SELECT-only for agency_analyst, full CRUD for agency_super_admin', async () => {
    // Super admin creates a shared credential
    const [created] = await withTenantContext(
      { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
      async (tx) => {
        return tx
          .insert(agencyIntegrations)
          .values({
            provider: 'google',
            authType: 'service_account',
            accountLabel: 'RLS Test Shared Google',
            accountEmail: 'rls-sa@test.iam.gserviceaccount.com',
            encryptedSecret: 'enc-secret',
            encryptionIv: 'enc-iv',
            encryptionAuthTag: 'enc-tag',
            scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
          })
          .returning();
      }
    );

    expect(created).toBeDefined();
    const integrationId = created!.id;

    try {
      // client_viewer and client_admin read 0 rows
      for (const role of ['client_viewer', 'client_admin'] as const) {
        const rows = await withTenantContext(
          { orgId: ORG_A, userId: USER_VIEWER, role },
          async (tx) => tx.select().from(agencyIntegrations)
        );
        expect(rows).toHaveLength(0);
      }

      // agency_analyst can SELECT metadata
      const analystRows = await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) =>
          tx
            .select({
              id: agencyIntegrations.id,
              provider: agencyIntegrations.provider,
              accountLabel: agencyIntegrations.accountLabel,
            })
            .from(agencyIntegrations)
            .where(eq(agencyIntegrations.id, integrationId))
      );
      expect(analystRows).toHaveLength(1);
      expect(analystRows[0]?.accountLabel).toBe('RLS Test Shared Google');

      // agency_analyst receives RLS error on INSERT / UPDATE / DELETE
      await expect(
        withTenantContext(
          { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
          async (tx) => {
            await tx.insert(agencyIntegrations).values({
              provider: 'bing',
              authType: 'api_key',
              accountLabel: 'Blocked Analyst Key',
              encryptedSecret: 'x',
              encryptionIv: 'y',
              encryptionAuthTag: 'z',
            });
          }
        )
      ).rejects.toThrow(/row-level security/i);

      const analystUpdated = await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) =>
          tx
            .update(agencyIntegrations)
            .set({ accountLabel: 'Tampered' })
            .where(eq(agencyIntegrations.id, integrationId))
            .returning()
      );
      expect(analystUpdated).toHaveLength(0);

      const analystDeleted = await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) =>
          tx
            .delete(agencyIntegrations)
            .where(eq(agencyIntegrations.id, integrationId))
            .returning()
      );
      expect(analystDeleted).toHaveLength(0);

      // agency_super_admin can UPDATE
      const [superUpdated] = await withTenantContext(
        { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
        async (tx) =>
          tx
            .update(agencyIntegrations)
            .set({ accountLabel: 'Updated Agency Google' })
            .where(eq(agencyIntegrations.id, integrationId))
            .returning()
      );
      expect(superUpdated?.accountLabel).toBe('Updated Agency Google');
    } finally {
      // agency_super_admin can DELETE
      await withTenantContext(
        { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
        async (tx) =>
          tx.delete(agencyIntegrations).where(eq(agencyIntegrations.id, integrationId))
      );
    }
  });

  it('7. keyword_clusters enforces tenant RLS: agency_analyst writes Org A, Org B sees 0 rows, client_viewer blocked from writing', async () => {
    const [inserted] = await withTenantContext(
      { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
      async (tx) =>
        tx
          .insert(keywordClusters)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            seedKeyword: 'dental implants',
            clusterName: 'Dental Implant Pricing',
            primaryIntent: 'transactional',
            pillarPageRecommendation: '/services/dental-implants-cost',
            keywordsJson: [],
            summary: 'Test RLS cluster summary',
            modelUsed: 'gemini-3.5-flash-lite',
            createdByUserId: USER_ANALYST,
          })
          .returning({ id: keywordClusters.id })
    );

    const clusterId = inserted?.id;
    expect(clusterId).toBeTruthy();
    if (!clusterId) return;

    try {
      // client_viewer cannot insert keyword_clusters
      await expect(
        withTenantContext(
          { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
          async (tx) => {
            await tx.insert(keywordClusters).values({
              organizationId: ORG_A,
              projectId: PROJECT_A1,
              seedKeyword: 'hack',
              clusterName: 'Unauthorized',
              primaryIntent: 'informational',
              pillarPageRecommendation: '/hack',
              keywordsJson: [],
              summary: 'Blocked',
              modelUsed: 'test',
            });
          }
        )
      ).rejects.toThrow(/row-level security/i);

      // Org B analyst sees 0 rows from Org A
      const orgBSeen = await withTenantContext(
        { orgId: ORG_B, userId: 'user-analyst-b', role: 'agency_analyst' },
        async (tx) =>
          tx
            .select()
            .from(keywordClusters)
            .where(eq(keywordClusters.id, clusterId))
      );
      expect(orgBSeen).toHaveLength(0);
    } finally {
      await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) =>
          tx.delete(keywordClusters).where(eq(keywordClusters.id, clusterId))
      );
    }
  });

  it('8. backlink_outreach_prospects enforces tenant RLS across orgs and blocks client_viewer inserts', async () => {
    const [inserted] = await withTenantContext(
      { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
      async (tx) =>
        tx
          .insert(backlinkOutreachProspects)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            competitorDomain: 'rival.example.com',
            sourceUrl: 'https://rival.example.com/resources',
            brokenUrl: 'https://dead-study.example.org/404',
            anchorText: 'ADA clinical guide',
            httpStatus: 404,
            recommendedReplacementUrl: '/guides/dental-care',
            outreachSubject: 'Broken link on your resources page',
            outreachPitch: 'Hi team, noticed a broken link to dead-study.example.org...',
            status: 'new',
            createdByUserId: USER_ANALYST,
          })
          .returning({ id: backlinkOutreachProspects.id })
    );

    const prospectId = inserted?.id;
    expect(prospectId).toBeTruthy();
    if (!prospectId) return;

    try {
      await expect(
        withTenantContext(
          { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
          async (tx) => {
            await tx.insert(backlinkOutreachProspects).values({
              organizationId: ORG_A,
              projectId: PROJECT_A1,
              competitorDomain: 'hack.com',
              sourceUrl: 'https://hack.com/a',
              brokenUrl: 'https://dead.com/b',
              httpStatus: 404,
              recommendedReplacementUrl: '/x',
              outreachSubject: 'Unauthorized',
              outreachPitch: 'Unauthorized',
            });
          }
        )
      ).rejects.toThrow(/row-level security/i);

      const orgBSeen = await withTenantContext(
        { orgId: ORG_B, userId: 'user-analyst-b', role: 'agency_analyst' },
        async (tx) =>
          tx
            .select()
            .from(backlinkOutreachProspects)
            .where(eq(backlinkOutreachProspects.id, prospectId))
      );
      expect(orgBSeen).toHaveLength(0);
    } finally {
      await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) =>
          tx
            .delete(backlinkOutreachProspects)
            .where(eq(backlinkOutreachProspects.id, prospectId))
      );
    }
  });

  it('9. geo_prompt_monitors allows client_viewer read-only on Project A1 while competitor_page_watches returns 0 rows to clients', async () => {
    const uniqueSuffix = `${Date.now()}`;
    const [monitor] = await withTenantContext(
      { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
      async (tx) =>
        tx
          .insert(geoPromptMonitors)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            promptText: `rls test prompt ${uniqueSuffix}`,
            createdByUserId: USER_ANALYST,
          })
          .returning({ id: geoPromptMonitors.id })
    );

    const [watch] = await withTenantContext(
      { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
      async (tx) =>
        tx
          .insert(competitorPageWatches)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            competitorDomain: 'rls-test.example.com',
            watchUrl: `https://rls-test-${uniqueSuffix}.example.com/pricing`,
            label: 'Pricing Page',
            createdByUserId: USER_ANALYST,
          })
          .returning({ id: competitorPageWatches.id })
    );

    const monitorId = monitor?.id;
    const watchId = watch?.id;
    expect(monitorId).toBeTruthy();
    expect(watchId).toBeTruthy();
    if (!monitorId || !watchId) return;

    try {
      await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) =>
          tx.insert(geoPromptRuns).values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            monitorId,
            engine: 'google_aio',
            brandMentioned: true,
            citationUrlsJson: ['https://acmedental.example.com/'],
            competitorMentionsJson: [],
            sentiment: 'positive',
            excerpt: 'Acme Dental appears in local top answers.',
          })
      );

      // client_viewer can read GEO prompt runs on Project A1, sees 0 rows on competitor_page_watches
      const clientRead = await withTenantContext(
        { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
        async (tx) => {
          const runs = await tx
            .select()
            .from(geoPromptRuns)
            .where(eq(geoPromptRuns.monitorId, monitorId));
          const watches = await tx.select().from(competitorPageWatches);
          return { runs, watches };
        }
      );
      expect(clientRead.runs).toHaveLength(1);
      expect(clientRead.watches).toHaveLength(0);

      // client_viewer cannot insert GEO monitors
      await expect(
        withTenantContext(
          { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
          async (tx) => {
            await tx.insert(geoPromptMonitors).values({
              organizationId: ORG_A,
              projectId: PROJECT_A1,
              promptText: 'unauthorized prompt',
            });
          }
        )
      ).rejects.toThrow(/row-level security/i);
    } finally {
      await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) => {
          await tx.delete(geoPromptMonitors).where(eq(geoPromptMonitors.id, monitorId));
          await tx.delete(competitorPageWatches).where(eq(competitorPageWatches.id, watchId));
        }
      );
    }
  });

  it('10. bulk_cwv_snapshots & bot_log_analyses allow client_viewer read-only on Project A1 while blocking writes', async () => {
    const [cwvRow] = await withTenantContext(
      { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
      async (tx) =>
        tx
          .insert(bulkCwvSnapshots)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            url: 'https://acmedental.example.com/',
            templateGroup: '/',
            strategy: 'mobile',
            performanceScore: 88,
            lcpMs: 2100,
            inpMs: 140,
            cls: 0.04,
            ttfbMs: 320,
          })
          .returning({ id: bulkCwvSnapshots.id })
    );

    const [logRow] = await withTenantContext(
      { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
      async (tx) =>
        tx
          .insert(botLogAnalyses)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            logFormat: 'combined',
            totalLines: 12,
            botRequestsCount: 9,
            searchBotHitsJson: { Googlebot: 5 },
            aiBotHitsJson: { GPTBot: 4 },
            statusBreakdownJson: { '200': 7, '404': 2 },
            wastedCrawlPct: '22.22',
            analyzedByUserId: USER_ANALYST,
          })
          .returning({ id: botLogAnalyses.id })
    );

    expect(cwvRow?.id).toBeTruthy();
    expect(logRow?.id).toBeTruthy();
    if (!cwvRow?.id || !logRow?.id) return;

    try {
      const clientRead = await withTenantContext(
        { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
        async (tx) => ({
          cwv: await tx.select().from(bulkCwvSnapshots).where(eq(bulkCwvSnapshots.id, cwvRow.id)),
          logs: await tx.select().from(botLogAnalyses).where(eq(botLogAnalyses.id, logRow.id)),
        })
      );
      expect(clientRead.cwv).toHaveLength(1);
      expect(clientRead.logs).toHaveLength(1);

      await expect(
        withTenantContext(
          { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
          async (tx) => {
            await tx.insert(bulkCwvSnapshots).values({
              organizationId: ORG_A,
              projectId: PROJECT_A1,
              url: 'https://acmedental.example.com/hack',
              templateGroup: '/hack',
              strategy: 'mobile',
            });
          }
        )
      ).rejects.toThrow(/row-level security/i);
    } finally {
      await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) => {
          await tx.delete(bulkCwvSnapshots).where(eq(bulkCwvSnapshots.id, cwvRow.id));
          await tx.delete(botLogAnalyses).where(eq(botLogAnalyses.id, logRow.id));
        }
      );
    }
  });

  it('11. organization_alert_settings restricts writes to super_admin and hides rows from clients; growth_playbook_artifacts isolates orgs', async () => {
    const [artifact] = await withTenantContext(
      { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
      async (tx) =>
        tx
          .insert(growthPlaybookArtifacts)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            artifactType: 'schema_jsonld',
            targetTopic: 'Dental Implants',
            outputJson: { recommendedSchemaTypes: ['LocalBusiness'] },
            modelUsed: 'gemini-3.5-flash-lite',
            createdByUserId: USER_ANALYST,
          })
          .returning({ id: growthPlaybookArtifacts.id })
    );

    const [alertRow] = await withTenantContext(
      { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
      async (tx) =>
        tx
          .insert(organizationAlertSettings)
          .values({
            organizationId: ORG_A,
            customPortalDomain: 'reports.acmedental.example.com',
            digestWebhookUrl: 'https://hooks.example.com/seo-digest',
            updatedByUserId: 'user-super-admin',
          })
          .onConflictDoUpdate({
            target: organizationAlertSettings.organizationId,
            set: { customPortalDomain: 'reports.acmedental.example.com' },
          })
          .returning({ id: organizationAlertSettings.id })
    );

    expect(artifact?.id).toBeTruthy();
    expect(alertRow?.id).toBeTruthy();
    if (!artifact?.id || !alertRow?.id) return;

    try {
      // client_viewer sees 0 rows in organization_alert_settings
      const clientAlerts = await withTenantContext(
        { orgId: ORG_A, userId: USER_VIEWER, role: 'client_viewer' },
        async (tx) => tx.select().from(organizationAlertSettings)
      );
      expect(clientAlerts).toHaveLength(0);

      // agency_analyst cannot insert organization_alert_settings for Org B
      await expect(
        withTenantContext(
          { orgId: ORG_B, userId: 'user-analyst-b', role: 'agency_analyst' },
          async (tx) => {
            await tx.insert(organizationAlertSettings).values({
              organizationId: ORG_B,
              digestEmailTo: 'blocked@agency.local',
            });
          }
        )
      ).rejects.toThrow(/row-level security/i);

      // Org B sees 0 growth artifacts from Org A
      const orgBArtifacts = await withTenantContext(
        { orgId: ORG_B, userId: 'user-analyst-b', role: 'agency_analyst' },
        async (tx) =>
          tx
            .select()
            .from(growthPlaybookArtifacts)
            .where(eq(growthPlaybookArtifacts.id, artifact.id))
      );
      expect(orgBArtifacts).toHaveLength(0);
    } finally {
      await withTenantContext(
        { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
        async (tx) => {
          await tx
            .delete(growthPlaybookArtifacts)
            .where(eq(growthPlaybookArtifacts.id, artifact.id));
          await tx
            .delete(organizationAlertSettings)
            .where(eq(organizationAlertSettings.id, alertRow.id));
        }
      );
    }
  });

  it('12. project_cms_connections: super_admin-only writes, analyst read-only, clients see nothing (M10)', async () => {
    const enc = { encryptedCredentials: 'c2VjcmV0', encryptionIv: 'aXY=', encryptionAuthTag: 'dGFn' };

    // agency_analyst cannot create a connection
    await expect(
      withTenantContext({ orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' }, async (tx) => {
        await tx.insert(projectCmsConnections).values({
          organizationId: ORG_A,
          projectId: PROJECT_A1,
          cmsType: 'wordpress',
          siteUrl: 'https://acmedental.example.com',
          ...enc,
        });
      })
    ).rejects.toThrow();

    const [row] = await withTenantContext(
      { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
      async (tx) =>
        tx
          .insert(projectCmsConnections)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            cmsType: 'wordpress',
            siteUrl: 'https://acmedental.example.com',
            ...enc,
          })
          .onConflictDoUpdate({ target: projectCmsConnections.projectId, set: { siteUrl: 'https://acmedental.example.com' } })
          .returning({ id: projectCmsConnections.id })
    );
    expect(row?.id).toBeTruthy();
    if (!row?.id) return;

    try {
      const analystView = await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) => tx.select().from(projectCmsConnections).where(eq(projectCmsConnections.id, row.id))
      );
      expect(analystView).toHaveLength(1);

      const analystUpdate = await withTenantContext(
        { orgId: ORG_A, userId: USER_ANALYST, role: 'agency_analyst' },
        async (tx) =>
          tx
            .update(projectCmsConnections)
            .set({ siteUrl: 'https://evil.example.com' })
            .where(eq(projectCmsConnections.id, row.id))
            .returning({ id: projectCmsConnections.id })
      );
      expect(analystUpdate).toHaveLength(0);

      for (const role of ['client_admin', 'client_viewer'] as const) {
        const rows = await withTenantContext({ orgId: ORG_A, userId: USER_VIEWER, role }, async (tx) =>
          tx.select().from(projectCmsConnections)
        );
        expect(rows).toHaveLength(0);
        const logs = await withTenantContext({ orgId: ORG_A, userId: USER_VIEWER, role }, async (tx) =>
          tx.select().from(cmsPublishLog)
        );
        expect(logs).toHaveLength(0);
      }

      const orgBView = await withTenantContext(
        { orgId: ORG_B, userId: 'user-analyst-b', role: 'agency_analyst' },
        async (tx) => tx.select().from(projectCmsConnections).where(eq(projectCmsConnections.id, row.id))
      );
      expect(orgBView).toHaveLength(0);
    } finally {
      await withTenantContext(
        { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
        async (tx) => tx.delete(projectCmsConnections).where(eq(projectCmsConnections.id, row.id))
      );
    }
  });

  it('13. security_* tables enforce super-admin-only RLS (blocking analysts and clients)', async () => {
    const [run] = await withTenantContext(
      { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
      async (tx) =>
        tx
          .insert(securityAuditRuns)
          .values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            scanType: 'live',
            status: 'completed',
            overallScore: 84,
            grade: 'B',
          })
          .returning({ id: securityAuditRuns.id })
    );
    expect(run?.id).toBeTruthy();
    if (!run?.id) return;

    try {
      await withTenantContext(
        { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
        async (tx) => {
          await tx.insert(securityAuditIssues).values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            runId: run.id,
            category: 'headers_cookies',
            ruleId: 'missing-csp',
            severity: 'high',
            urlOrFile: 'https://acmedental.example.com/',
            title: 'Missing Content-Security-Policy header',
            evidenceMasked: 'content-security-policy: <absent>',
            fingerprintHash: 'a'.repeat(64),
          });
          await tx.insert(securityRepoConnections).values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            provider: 'github',
            repoUrl: 'https://github.com/org-a/site',
            isPrivate: true,
            encryptedToken: 'enc',
            encryptionIv: 'iv',
            encryptionAuthTag: 'tag',
          });
          await tx.insert(securityChecklistItems).values({
            organizationId: ORG_A,
            projectId: PROJECT_A1,
            checklistScope: 'production_103',
            itemKey: 'prod-001',
            itemNumber: 1,
            section: 'Database & Data Management',
            title: 'Indexes',
            verificationMode: 'auto_repo',
            status: 'pass',
          });
        }
      );

      for (const nonSuperRole of ['agency_analyst', 'client_admin', 'client_viewer'] as const) {
        const uid = nonSuperRole === 'agency_analyst' ? USER_ANALYST : USER_VIEWER;
        const read = await withTenantContext({ orgId: ORG_A, userId: uid, role: nonSuperRole }, async (tx) => ({
          runs: await tx.select().from(securityAuditRuns),
          issues: await tx.select().from(securityAuditIssues),
          repos: await tx.select().from(securityRepoConnections),
          checklist: await tx.select().from(securityChecklistItems),
          pubs: await tx.select().from(securityPublications),
        }));
        expect(read.runs).toHaveLength(0);
        expect(read.issues).toHaveLength(0);
        expect(read.repos).toHaveLength(0);
        expect(read.checklist).toHaveLength(0);
        expect(read.pubs).toHaveLength(0);

        await expect(
          withTenantContext({ orgId: ORG_A, userId: uid, role: nonSuperRole }, async (tx) => {
            await tx.insert(securityAuditRuns).values({
              organizationId: ORG_A,
              projectId: PROJECT_A1,
              scanType: 'live',
            });
          })
        ).rejects.toThrow(/row-level security/i);
      }
    } finally {
      await withTenantContext(
        { orgId: ORG_A, userId: 'user-super-admin', role: 'agency_super_admin' },
        async (tx) => {
          await tx.delete(securityChecklistItems).where(eq(securityChecklistItems.projectId, PROJECT_A1));
          await tx.delete(securityRepoConnections).where(eq(securityRepoConnections.projectId, PROJECT_A1));
          await tx.delete(securityAuditRuns).where(eq(securityAuditRuns.id, run.id));
        }
      );
    }
  });
});
