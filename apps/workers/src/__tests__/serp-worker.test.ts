import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '@seo/db';
import {
  apiUsageLedger,
  globalSerpCache,
  organization,
  rankHistory,
  trackedKeywords,
} from '@seo/db/schema';
import type { CircuitBreakerStore } from '@seo/providers';
import { processSerpJob } from '../workers/serp-worker.js';

const KW_1_ID = '11111111-1111-4111-8111-111111111111';
const KW_2_ID = '22222222-2222-4222-8222-222222222222';
const PROJECT_A1_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PROJECT_B1_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function createOpenCircuitStore(): CircuitBreakerStore {
  return {
    async get(key) {
      return key === 'cb:openserp:google' ? 'open' : null;
    },
    async set() {},
    async incr() {
      return 1;
    },
    async expire() {},
    async del() {},
  };
}

function createFakeSerpDb() {
  const rankRows: Array<Record<string, unknown>> = [];
  const serpCacheRows: Array<Record<string, unknown>> = [];
  const ledgerRows: Array<Record<string, unknown>> = [];
  const touchedKeywords: string[] = [];

  let orgBudgetIdx = 0;

  const db = {
    select: () => ({
      from: (table: unknown) => {
        const chain = {
          innerJoin: () => chain,
          where: () => {
            if (table === trackedKeywords) {
              return Promise.resolve([
                {
                  id: KW_1_ID,
                  organizationId: 'org-a',
                  projectId: PROJECT_A1_ID,
                  keyword: 'dental implants austin',
                  country: 'US',
                  language: 'en',
                  device: 'desktop',
                  trackFrequency: 'weekly',
                  maxDepth: 20,
                  lastCheckedAt: null,
                  normalizedDomain: 'acmedental.example.com',
                },
                {
                  id: KW_2_ID,
                  organizationId: 'org-b',
                  projectId: PROJECT_B1_ID,
                  keyword: 'personal injury lawyer',
                  country: 'US',
                  language: 'en',
                  device: 'desktop',
                  trackFrequency: 'weekly',
                  maxDepth: 20,
                  lastCheckedAt: null,
                  normalizedDomain: 'betalegal.example.com',
                },
              ]);
            }
            if (table === globalSerpCache) {
              return Promise.resolve([]);
            }
            if (table === organization) {
              orgBudgetIdx += 1;
              // org-a has $5.00 budget, org-b has $0.00 (over budget -> skipped cleanly)
              return Promise.resolve([
                { monthlyApiBudgetCents: orgBudgetIdx === 1 ? 500 : 0 },
              ]);
            }
            if (table === apiUsageLedger) {
              return Promise.resolve([{ spent: 0 }]);
            }
            return Promise.resolve([]);
          },
        };
        return chain;
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        if (table === apiUsageLedger) {
          ledgerRows.push(vals);
          return Promise.resolve();
        }
        return {
          onConflictDoUpdate: async () => {
            if (table === rankHistory) rankRows.push(vals);
            if (table === globalSerpCache) serpCacheRows.push(vals);
          },
        };
      },
    }),
    update: (table: unknown) => ({
      set: () => ({
        where: () => {
          if (table === trackedKeywords) touchedKeywords.push('updated');
          return Promise.resolve();
        },
      }),
    }),
  } as unknown as Database;

  return { db, rankRows, serpCacheRows, ledgerRows, touchedKeywords };
}

describe('serp-worker Standard Queue fallback & delayed poller', () => {
  beforeEach(() => {
    process.env.DATAFORSEO_ENV = 'sandbox';
    process.env.MOCK_PAID_PROVIDERS = 'true';
    process.env.SERP_POLL_DELAY_MS = '100';
    delete process.env.SERPER_API_KEY;
  });

  afterEach(() => {
    delete process.env.MOCK_PAID_PROVIDERS;
    delete process.env.SERP_POLL_DELAY_MS;
  });

  it('posts Standard Queue tasks when OpenSERP breaker is open, skips over-budget orgs, and processes delayed poll result', async () => {
    const state = createFakeSerpDb();
    const scheduledPolls: Array<{ payload: unknown; delayMs: number }> = [];

    const batchRes = await processSerpJob(
      { type: 'check-serp-batch' },
      {
        db: state.db,
        circuitStore: createOpenCircuitStore(),
        schedulePollJob: async (payload, delayMs) => {
          scheduledPolls.push({ payload, delayMs });
        },
      }
    );

    expect(batchRes.standardQueuePosted).toBe(1);
    expect(batchRes.skippedOverBudgetOrgs).toBe(1);
    expect(scheduledPolls).toHaveLength(1);
    expect(scheduledPolls[0]?.delayMs).toBe(100);

    // Execute the scheduled delayed poll job
    const pollRes = await processSerpJob(scheduledPolls[0]!.payload, {
      db: state.db,
    });

    expect(pollRes.standardQueuePolled).toBe(1);
    expect(state.serpCacheRows).toHaveLength(1);
    expect(state.rankRows).toHaveLength(1);
    expect(state.rankRows[0]?.position).toBe(2); // acmedental.example.com is rank 2 in fixture
    expect(state.rankRows[0]?.source).toBe('dataforseo');
    expect(state.ledgerRows[0]?.queueMode).toBe('standard');
  });

  it('contains zero references to DataForSEO SERP /live/ endpoints', () => {
    const src = readFileSync(
      resolve(process.cwd(), 'src/workers/serp-worker.ts'),
      'utf8'
    );
    expect(src).not.toMatch(/\/v3\/serp\/google\/organic\/live/);
  });
});

// ---------------------------------------------------------------------------
// Daily / city-level tracking: Serper fallback and fresh-cache rule
// ---------------------------------------------------------------------------
function createSingleKeywordDb(opts: {
  keyword: Record<string, unknown>;
  cacheRow?: Record<string, unknown>;
  budgetCents?: number;
}) {
  const rankRows: Array<Record<string, unknown>> = [];
  const ledgerRows: Array<Record<string, unknown>> = [];
  const db = {
    select: () => ({
      from: (table: unknown) => {
        const chain = {
          innerJoin: () => chain,
          where: () => {
            if (table === trackedKeywords) return Promise.resolve([opts.keyword]);
            if (table === globalSerpCache) return Promise.resolve(opts.cacheRow ? [opts.cacheRow] : []);
            if (table === organization) return Promise.resolve([{ monthlyApiBudgetCents: opts.budgetCents ?? 500 }]);
            if (table === apiUsageLedger) return Promise.resolve([{ spent: 0 }]);
            return Promise.resolve([]);
          },
        };
        return chain;
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        if (table === apiUsageLedger) {
          ledgerRows.push(vals);
          return Promise.resolve();
        }
        return {
          onConflictDoUpdate: async () => {
            if (table === rankHistory) rankRows.push(vals);
          },
        };
      },
    }),
    update: () => ({ set: () => ({ where: () => Promise.resolve() }) }),
  } as unknown as Database;
  return { db, rankRows, ledgerRows };
}

const closedCircuit: CircuitBreakerStore = {
  async get() {
    return null;
  },
  async set() {},
  async incr() {
    return 1;
  },
  async expire() {},
  async del() {},
};

const baseKeyword = {
  id: KW_1_ID,
  organizationId: 'org-a',
  projectId: PROJECT_A1_ID,
  keyword: 'dental implants austin',
  country: 'US',
  language: 'en',
  device: 'desktop',
  maxDepth: 20,
  lastCheckedAt: null,
  normalizedDomain: 'acmedental.example.com',
};

describe('serp-worker daily and city-level tracking', () => {
  beforeEach(() => {
    process.env.MOCK_PAID_PROVIDERS = 'true';
    process.env.SERPER_API_KEY = 'test-key';
    process.env.OPENSERP_ENABLED = 'true';
    process.env.MOCK_SIDECARS = 'true';
    process.env.OPENSERP_PACE_MS = '0';
  });
  afterEach(() => {
    delete process.env.MOCK_PAID_PROVIDERS;
    delete process.env.SERPER_API_KEY;
    delete process.env.MOCK_SIDECARS;
    delete process.env.OPENSERP_PACE_MS;
  });

  it('checks a city-level keyword through Serper (OpenSERP cannot target a city) and books its cost', async () => {
    const state = createSingleKeywordDb({
      keyword: { ...baseKeyword, trackFrequency: 'daily', locationName: 'Austin,Texas,United States' },
    });
    const res = await processSerpJob({ type: 'check-serp-batch' }, { db: state.db, circuitStore: closedCircuit });
    expect(res.openSerpChecked).toBe(0);
    expect(res.serperChecked).toBe(1);
    expect(state.rankRows[0]).toMatchObject({ position: 1, source: 'serper' });
    expect(state.ledgerRows[0]).toMatchObject({ provider: 'serper', estimatedCostMicroUsd: 2_000 });
  });

  it('does not spend on Serper when the monthly budget is exhausted', async () => {
    const state = createSingleKeywordDb({
      keyword: { ...baseKeyword, trackFrequency: 'daily', locationName: 'Austin,Texas,United States' },
      budgetCents: 0,
    });
    const res = await processSerpJob({ type: 'check-serp-batch' }, { db: state.db, circuitStore: closedCircuit });
    expect(res.serperChecked).toBe(0);
    expect(state.ledgerRows.some((r) => r.provider === 'serper')).toBe(false);
  });

  it('reuses a 3-day-old cached result for a weekly keyword but refreshes it for a daily keyword', async () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000);
    const cacheRow = {
      organicResultsJson: [{ rank: 4, url: 'https://acmedental.example.com/' }],
      provider: 'openserp',
      fetchedAt: threeDaysAgo,
    };
    const weekly = createSingleKeywordDb({ keyword: { ...baseKeyword, trackFrequency: 'weekly', locationName: null }, cacheRow });
    const w = await processSerpJob({ type: 'check-serp-batch' }, { db: weekly.db, circuitStore: closedCircuit });
    expect(w.cacheHits).toBe(1);
    expect(weekly.rankRows[0]?.position).toBe(4);

    const daily = createSingleKeywordDb({
      keyword: { ...baseKeyword, trackFrequency: 'daily', locationName: null, lastCheckedAt: threeDaysAgo },
      cacheRow,
    });
    const d = await processSerpJob({ type: 'check-serp-batch' }, { db: daily.db, circuitStore: closedCircuit });
    expect(d.cacheHits).toBe(0);
    // The OpenSERP fixture has only 3 results for a top-20 check: too short to trust,
    // so the check falls through to Serper (2 pages = 2 credits).
    expect(d.openSerpChecked).toBe(0);
    expect(d.serperChecked).toBe(1);
    expect(daily.ledgerRows.find((r) => r.provider === 'serper')?.estimatedCostMicroUsd).toBe(2_000);
  });
});
