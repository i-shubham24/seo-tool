import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSecret } from '@seo/db/crypto';
import type { Database } from '@seo/db';
import { ga4DailyMetrics, gscDailyMetrics } from '@seo/db/schema';
import { processSyncJob } from '../workers/sync-worker.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = 'org-a';

function createFakeAdminDb() {
  process.env.ENCRYPTION_MASTER_KEY =
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const encryptedToken = encryptSecret('1//mock-oauth-refresh-token');

  const insertedTables: Array<{ table: unknown; values: unknown }> = [];

  const selectResults = {
    project: [
      {
        id: PROJECT_ID,
        organizationId: ORG_ID,
        name: 'Acme Dental Main',
        domain: 'https://acmedental.example.com',
        normalizedDomain: 'acmedental.example.com',
        gscPropertyUri: 'sc-domain:acmedental.example.com',
        ga4PropertyId: 'properties/12345',
        bingSiteUrl: 'https://acmedental.example.com',
        targetCountry: 'US',
        isActive: true,
      },
    ],
    integrations: [
      {
        id: 'int-gsc',
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        provider: 'google_gsc',
        ...encryptedToken,
      },
      {
        id: 'int-ga4',
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        provider: 'google_ga4',
        ...encryptedToken,
      },
      {
        id: 'int-bing',
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        provider: 'bing_webmaster',
        ...encryptedToken,
      },
    ],
    competitors: [
      {
        projectId: PROJECT_ID,
        normalizedDomain: 'competitor-one.example.com',
      },
    ],
  };

  let selectCall = 0;

  const fakeDb = {
    select: () => ({
      from: () => ({
        where: () => {
          selectCall += 1;
          if (selectCall === 1) return Promise.resolve(selectResults.project);
          if (selectCall === 2) return Promise.resolve(selectResults.integrations);
          if (selectCall === 3) return Promise.resolve(selectResults.project);
          return Promise.resolve(selectResults.competitors);
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: unknown) => {
        insertedTables.push({ table, values });
        return {
          onConflictDoUpdate: () => Promise.resolve(),
        };
      },
    }),
    update: () => ({
      set: () => ({
        where: () => Promise.resolve(),
      }),
    }),
  } as unknown as Database;

  return { fakeDb, insertedTables };
}

describe('sync-worker with MOCK_FREE_PROVIDERS=true', () => {
  beforeEach(() => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
  });

  afterEach(() => {
    delete process.env.MOCK_FREE_PROVIDERS;
    vi.restoreAllMocks();
  });

  it('syncs GSC, GA4, Bing, and OpenPageRank and logs $0 cost to api_usage_ledger', async () => {
    const { fakeDb, insertedTables } = createFakeAdminDb();

    const result = await processSyncJob(
      {
        type: 'sync-project-all',
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        backfillDays: 4,
      },
      fakeDb
    );

    expect(result.gscRowsUpserted).toBeGreaterThan(0);
    expect(result.ga4RowsUpserted).toBe(2);
    expect(result.bingSnapshotsUpserted).toBe(1);
    expect(result.openPageRankDomainsUpdated).toBe(2);

    const ledgerEntries = insertedTables
      .map((entry) => entry.values)
      .filter(
        (v): v is { provider: string; estimatedCostMicroUsd: number; queueMode: string } =>
          v !== null &&
          typeof v === 'object' &&
          !Array.isArray(v) &&
          'estimatedCostMicroUsd' in v
      );

    expect(ledgerEntries.length).toBeGreaterThanOrEqual(4);
    expect(ledgerEntries.every((e) => e.estimatedCostMicroUsd === 0)).toBe(true);
    expect(ledgerEntries.every((e) => e.queueMode === 'local')).toBe(true);
  });

  it('syncs two separate Org A and Org B projects bound to the same shared Google agency_integration_id while preserving org/project isolation', async () => {
    process.env.ENCRYPTION_MASTER_KEY =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const sharedGoogleId = '99999999-9999-4999-8999-999999999991';
    const sharedEnc = encryptSecret(
      JSON.stringify({
        type: 'service_account',
        private_key:
          '-----BEGIN PRIVATE KEY-----\nabcdef1234567890abcdef1234567890\n-----END PRIVATE KEY-----',
        client_email: 'shared@agency.iam.gserviceaccount.com',
        token_uri: 'https://oauth2.googleapis.com/token',
      })
    );

    const projectA = {
      id: '11111111-1111-4111-8111-111111111111',
      organizationId: 'org-a',
      name: 'Org A Project',
      domain: 'https://alpha.example.com',
      normalizedDomain: 'alpha.example.com',
      gscPropertyUri: 'sc-domain:alpha.example.com',
      ga4PropertyId: 'properties/1001',
      bingSiteUrl: null,
      googleAgencyIntegrationId: sharedGoogleId,
      bingAgencyIntegrationId: null,
      targetCountry: 'US',
      isActive: true,
    };

    const projectB = {
      id: '33333333-3333-4333-8333-333333333333',
      organizationId: 'org-b',
      name: 'Org B Project',
      domain: 'https://beta.example.com',
      normalizedDomain: 'beta.example.com',
      gscPropertyUri: 'sc-domain:beta.example.com',
      ga4PropertyId: 'properties/2002',
      bingSiteUrl: null,
      googleAgencyIntegrationId: sharedGoogleId,
      bingAgencyIntegrationId: null,
      targetCountry: 'US',
      isActive: true,
    };

    const makeSharedProjectDb = (proj: typeof projectA) => {
      const insertedRows: Array<{ table: unknown; values: unknown }> = [];
      let call = 0;

      const makeChain = (rows: unknown[]) => ({
        where: () => ({
          limit: () => Promise.resolve(rows),
          then: (resolve: (v: unknown[]) => void) => resolve(rows),
        }),
      });

      const db = {
        select: () => ({
          from: () => {
            call += 1;
            if (call === 1) return makeChain([proj]); // load project
            if (call === 2) return makeChain([]); // empty project_integrations override
            if (call === 3 || call === 4) {
              // agency_integrations lookup for GSC & GA4
              return makeChain([
                {
                  id: sharedGoogleId,
                  provider: 'google',
                  authType: 'service_account',
                  encryptedSecret: sharedEnc.encryptedRefreshToken,
                  encryptionIv: sharedEnc.encryptionIv,
                  encryptionAuthTag: sharedEnc.encryptionAuthTag,
                },
              ]);
            }
            if (call === 5) return makeChain([proj]); // OPR projects
            return makeChain([]); // OPR competitors
          },
        }),
        insert: (table: unknown) => ({
          values: (values: unknown) => {
            insertedRows.push({ table, values });
            return { onConflictDoUpdate: () => Promise.resolve() };
          },
        }),
        update: () => ({
          set: () => ({ where: () => Promise.resolve() }),
        }),
      } as unknown as Database;

      return { db, insertedRows };
    };

    const simA = makeSharedProjectDb(projectA);
    const simB = makeSharedProjectDb(projectB);

    const resA = await processSyncJob(
      {
        type: 'sync-project-all',
        projectId: projectA.id,
        organizationId: 'org-a',
        backfillDays: 2,
      },
      simA.db
    );
    const resB = await processSyncJob(
      {
        type: 'sync-project-all',
        projectId: projectB.id,
        organizationId: 'org-b',
        backfillDays: 2,
      },
      simB.db
    );

    expect(resA.gscRowsUpserted).toBeGreaterThan(0);
    expect(resA.ga4RowsUpserted).toBe(2);
    expect(resB.gscRowsUpserted).toBeGreaterThan(0);
    expect(resB.ga4RowsUpserted).toBe(2);

    const orgAGscWrites = simA.insertedRows
      .filter((r) => r.table === gscDailyMetrics)
      .flatMap((r) => r.values as Array<{ organizationId: string; projectId: string }>);
    const orgBGscWrites = simB.insertedRows
      .filter((r) => r.table === gscDailyMetrics)
      .flatMap((r) => r.values as Array<{ organizationId: string; projectId: string }>);

    expect(orgAGscWrites.every((w) => w.organizationId === 'org-a' && w.projectId === projectA.id)).toBe(true);
    expect(orgBGscWrites.every((w) => w.organizationId === 'org-b' && w.projectId === projectB.id)).toBe(true);

    const orgAGa4Writes = simA.insertedRows
      .filter((r) => r.table === ga4DailyMetrics)
      .map((r) => r.values as { organizationId: string; projectId: string });
    const orgBGa4Writes = simB.insertedRows
      .filter((r) => r.table === ga4DailyMetrics)
      .map((r) => r.values as { organizationId: string; projectId: string });

    expect(orgAGa4Writes.every((w) => w.organizationId === 'org-a' && w.projectId === projectA.id)).toBe(true);
    expect(orgBGa4Writes.every((w) => w.organizationId === 'org-b' && w.projectId === projectB.id)).toBe(true);
  });
});
