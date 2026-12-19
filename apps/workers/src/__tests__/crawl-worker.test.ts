import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '@seo/db';
import { apiUsageLedger, auditIssues, auditRuns, gscDailyMetrics, projects } from '@seo/db/schema';
import { processCrawlJob } from '../workers/crawl-worker.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const ORG_ID = 'org-a';
const RUN_1_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RUN_2_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUN_3_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function createStatefulFakeDb() {
  const runsStore = new Map<string, Record<string, unknown>>([
    [RUN_1_ID, { id: RUN_1_ID, projectId: PROJECT_ID, status: 'queued' }],
    [RUN_2_ID, { id: RUN_2_ID, projectId: PROJECT_ID, status: 'queued' }],
    [RUN_3_ID, { id: RUN_3_ID, projectId: PROJECT_ID, status: 'queued' }],
  ]);
  const issuesStore: Array<Record<string, unknown>> = [];
  const ledgerStore: Array<Record<string, unknown>> = [];

  let activeRunIdForUpdate = RUN_1_ID;

  function makeExecutor() {
    return {
      select: () => ({
        from: (table: unknown) => {
          const chain = {
            where: () => chain,
            groupBy: () => chain,
            orderBy: () => chain,
            limit: (n: number) => {
              if (table === gscDailyMetrics) {
                return Promise.resolve([
                  { page: 'https://acmedental.example.com/services/dental-implants', impressions: 500 },
                  { page: 'https://acmedental.example.com/teeth-whitening', impressions: 320 },
                ]);
              }
              if (table === auditRuns) {
                const completed = Array.from(runsStore.values()).filter(
                  (r) => r.status === 'completed'
                );
                const latest = completed[completed.length - 1];
                return Promise.resolve(latest ? [latest] : []);
              }
              return Promise.resolve(n > 0 ? [] : []);
            },
            then: (resolve: (val: unknown) => void) => {
              if (table === projects) {
                resolve([
                  {
                    id: PROJECT_ID,
                    organizationId: ORG_ID,
                    normalizedDomain: 'acmedental.example.com',
                  },
                ]);
              } else if (table === auditIssues) {
                const completed = Array.from(runsStore.values()).filter(
                  (r) => r.status === 'completed'
                );
                const prevRun = completed[completed.length - 1];
                const activePrev = prevRun
                  ? issuesStore.filter(
                      (i) => i.auditRunId === prevRun.id && i.diffStatus !== 'fixed'
                    )
                  : [];
                resolve(activePrev);
              } else {
                resolve([]);
              }
            },
          };
          return chain;
        },
      }),
      insert: (table: unknown) => ({
        values: (vals: unknown) => {
          if (table === auditIssues && Array.isArray(vals)) {
            issuesStore.push(...(vals as Array<Record<string, unknown>>));
          } else if (table === apiUsageLedger && vals && typeof vals === 'object') {
            ledgerStore.push(vals as Record<string, unknown>);
          }
          return Promise.resolve();
        },
      }),
      update: (table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: () => {
            if (table === auditRuns) {
              const existing = runsStore.get(activeRunIdForUpdate) ?? {};
              runsStore.set(activeRunIdForUpdate, { ...existing, ...patch });
            }
            return Promise.resolve();
          },
        }),
      }),
    };
  }

  const db = {
    ...makeExecutor(),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(makeExecutor()),
    setCurrentRunId: (id: string) => {
      activeRunIdForUpdate = id;
    },
  };

  return {
    db: db as unknown as Database & { setCurrentRunId: (id: string) => void },
    runsStore,
    issuesStore,
    ledgerStore,
  };
}

describe('crawl-worker sequential execution, CWV & exit-code-3 failure safety', () => {
  beforeEach(() => {
    process.env.MOCK_AUDIT_PROVIDER = 'true';
    process.env.MOCK_FREE_PROVIDERS = 'true';
  });

  afterEach(() => {
    delete process.env.MOCK_AUDIT_PROVIDER;
    delete process.env.MOCK_FREE_PROVIDERS;
    delete process.env.MOCK_AUDIT_EXIT_CODE;
  });

  it('runs sequential crawls with regression diffing, PageSpeed CWV, $0 ledger logs, and preserves baseline on exit code 3', async () => {
    const state = createStatefulFakeDb();

    // Job 1: Run 1
    state.db.setCurrentRunId(RUN_1_ID);
    const res1 = await processCrawlJob(
      {
        auditRunId: RUN_1_ID,
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        level: 'surface',
        maxPages: 100,
        disableDiscoveryProbes: false,
        fixtureName: 'run1',
      },
      { db: state.db }
    );

    expect(res1.status).toBe('completed');
    expect(res1.newIssuesCount).toBe(5);
    expect(res1.fixedIssuesCount).toBe(0);

    const run1Row = state.runsStore.get(RUN_1_ID);
    expect(run1Row?.healthScore).toBe(74);
    expect(run1Row?.cwvSnapshotJson).toBeTruthy();

    // Job 2: Run 2 (fixes 2, keeps 3, adds 1)
    state.db.setCurrentRunId(RUN_2_ID);
    const res2 = await processCrawlJob(
      {
        auditRunId: RUN_2_ID,
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        level: 'surface',
        maxPages: 100,
        disableDiscoveryProbes: false,
        fixtureName: 'run2',
      },
      { db: state.db }
    );

    expect(res2.status).toBe('completed');
    expect(res2.fixedIssuesCount).toBe(2);
    expect(res2.newIssuesCount).toBe(1);

    const run2Issues = state.issuesStore.filter((i) => i.auditRunId === RUN_2_ID);
    expect(run2Issues.filter((i) => i.diffStatus === 'new')).toHaveLength(1);
    expect(run2Issues.filter((i) => i.diffStatus === 'persisting')).toHaveLength(3);
    expect(run2Issues.filter((i) => i.diffStatus === 'fixed')).toHaveLength(2);

    // Job 3: Simulated exit code 3 (WAF block)
    state.db.setCurrentRunId(RUN_3_ID);
    process.env.MOCK_AUDIT_EXIT_CODE = '3';
    const res3 = await processCrawlJob(
      {
        auditRunId: RUN_3_ID,
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        level: 'surface',
        maxPages: 100,
        disableDiscoveryProbes: false,
      },
      { db: state.db }
    );

    expect(res3.status).toBe('failed');
    expect(res3.errorMessage).toMatch(/WAF/i);

    // Prior completed baseline (Run 2) remains intact!
    expect(state.runsStore.get(RUN_2_ID)?.status).toBe('completed');
    expect(state.runsStore.get(RUN_2_ID)?.healthScore).toBe(86);

    // Every ledger entry is $0 and queueMode = 'local'
    expect(state.ledgerStore.length).toBeGreaterThanOrEqual(4);
    expect(state.ledgerStore.every((l) => l.estimatedCostMicroUsd === 0)).toBe(true);
    expect(state.ledgerStore.every((l) => l.queueMode === 'local')).toBe(true);
  });
});
