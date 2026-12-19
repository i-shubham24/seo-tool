import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@seo/db';
import {
  apiUsageLedger,
  globalCompetitorGapCache,
  globalDomainCache,
  globalKeywordCache,
  globalSerpCache,
  organization,
} from '@seo/db/schema';
import { InvalidAuditTargetError, validateHttpTargetUrl } from '../audit/validate-target.js';
import {
  BudgetExceededError,
  CircuitOpenError,
  ForbiddenRoleError,
  UnsafeEnvConfigError,
} from '../errors.js';
import { getDataForSeoBaseUrl, postSerpStandardTasks } from '../paid/dataforseo.js';
import { lookupCompetitorGap, lookupSerpWithWaterfall } from '../services/seo-lookups.js';
import { searchOpenSerpGoogle, type CircuitBreakerStore } from '../sidecars/openserp.js';
import { crawlPagesWithCrawl4Ai } from '../sidecars/crawl4ai.js';

function createMemoryCircuitStore(): CircuitBreakerStore & {
  store: Map<string, string>;
  ttls: Map<string, number>;
} {
  const store = new Map<string, string>();
  const ttls = new Map<string, number>();
  return {
    store,
    ttls,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value, _exFlag, ttlSeconds) {
      store.set(key, value);
      ttls.set(key, ttlSeconds);
    },
    async incr(key) {
      const next = Number(store.get(key) ?? '0') + 1;
      store.set(key, String(next));
      return next;
    },
    async expire(key, seconds) {
      ttls.set(key, seconds);
    },
    async del(key) {
      store.delete(key);
    },
  };
}

function createWaterfallFakeDb(budgets: Record<string, number>) {
  const gapCache = new Map<string, Record<string, unknown>>();
  const serpCache = new Map<string, Record<string, unknown>>();
  const kwCache = new Map<string, Record<string, unknown>>();
  const domainCache = new Map<string, Record<string, unknown>>();
  const ledger: Array<Record<string, unknown>> = [];

  let activeOrgId = 'org-a';

  const makeExec = () => ({
    execute: async () => ({ rows: [] }),
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          if (table === globalCompetitorGapCache) {
            return Promise.resolve(Array.from(gapCache.values()));
          }
          if (table === globalSerpCache) {
            return Promise.resolve(Array.from(serpCache.values()));
          }
          if (table === globalKeywordCache) {
            return Promise.resolve(Array.from(kwCache.values()));
          }
          if (table === globalDomainCache) {
            return Promise.resolve(Array.from(domainCache.values()));
          }
          if (table === organization) {
            return Promise.resolve([
              { monthlyApiBudgetCents: budgets[activeOrgId] ?? 0 },
            ]);
          }
          if (table === apiUsageLedger) {
            const total = ledger
              .filter((l) => l.organizationId === activeOrgId)
              .reduce((s, l) => s + Number(l.estimatedCostMicroUsd ?? 0), 0);
            return Promise.resolve([{ spent: total }]);
          }
          return Promise.resolve([]);
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        if (table === apiUsageLedger) {
          ledger.push(vals);
          return Promise.resolve();
        }
        return {
          onConflictDoUpdate: async () => {
            if (table === globalCompetitorGapCache) {
              gapCache.set(String(vals.gapHash), vals);
            } else if (table === globalSerpCache) {
              serpCache.set(String(vals.serpHash), vals);
            } else if (table === globalKeywordCache) {
              kwCache.set(String(vals.keywordHash), vals);
            } else if (table === globalDomainCache) {
              domainCache.set(String(vals.domainHash), vals);
            }
          },
        };
      },
    }),
  });

  const db = {
    ...makeExec(),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(makeExec()),
    setActiveOrg: (orgId: string) => {
      activeOrgId = orgId;
    },
  };

  return {
    db: db as unknown as Database & { setActiveOrg: (orgId: string) => void },
    ledger,
    gapCache,
    serpCache,
  };
}

describe('Milestone 5 Cost-First Waterfall & Guardrails', () => {
  beforeEach(() => {
    process.env.DATAFORSEO_ENV = 'sandbox';
    process.env.MOCK_PAID_PROVIDERS = 'true';
    process.env.MOCK_SIDECARS = 'true';
  });

  afterEach(() => {
    delete process.env.MOCK_PAID_PROVIDERS;
    delete process.env.MOCK_SIDECARS;
    delete process.env.MOCK_OPENSERP_CAPTCHA;
    vi.restoreAllMocks();
  });

  it('1. Cross-Tenant Cache Hit: Org A misses -> DataForSEO Sandbox; Org B hits Zone B cache at $0 with 0 outbound HTTP calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const state = createWaterfallFakeDb({ 'org-a': 500, 'org-b': 500 });

    // Org A lookup -> Cache Miss -> Tier 3 Sandbox
    state.db.setActiveOrg('org-a');
    const resA = await lookupCompetitorGap({
      db: state.db,
      organizationId: 'org-a',
      callerRole: 'agency_analyst',
      gapType: 'keyword_intersection',
      domainA: 'acmedental.example.com',
      domainB: 'competitor-one.example.com',
    });

    expect(resA.cacheHit).toBe(false);
    expect(resA.provider).toBe('dataforseo');
    expect(resA.sandbox).toBe(true);
    expect(resA.data.length).toBeGreaterThan(0);

    // Org B identical lookup -> Global Cache Hit -> $0, 0 HTTP calls
    state.db.setActiveOrg('org-b');
    const resB = await lookupCompetitorGap({
      db: state.db,
      organizationId: 'org-b',
      callerRole: 'agency_analyst',
      gapType: 'keyword_intersection',
      domainA: 'acmedental.example.com',
      domainB: 'competitor-one.example.com',
    });

    expect(resB.cacheHit).toBe(true);
    expect(resB.provider).toBe('cache');
    expect(resB.estimatedCostMicroUsd).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    const orgBLedger = state.ledger.filter((l) => l.organizationId === 'org-b');
    expect(orgBLedger).toHaveLength(1);
    expect(orgBLedger[0]?.cacheHit).toBe(true);
    expect(orgBLedger[0]?.estimatedCostMicroUsd).toBe(0);
  });

  it('2. Budget Cap Enforcement: monthly_api_budget_cents = 0 throws BudgetExceededError (402) BEFORE outbound HTTP even in sandbox', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const state = createWaterfallFakeDb({ 'org-a': 0 });

    await expect(
      lookupCompetitorGap({
        db: state.db,
        organizationId: 'org-a',
        callerRole: 'agency_analyst',
        gapType: 'keyword_intersection',
        domainA: 'acmedental.example.com',
        domainB: 'competitor-one.example.com',
      })
    ).rejects.toThrow(BudgetExceededError);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(state.ledger).toHaveLength(0);
  });

  it('3. Client Role Block: client_admin and client_viewer get 403 ForbiddenRoleError before cache or API', async () => {
    const state = createWaterfallFakeDb({ 'org-a': 500 });

    for (const role of ['client_admin', 'client_viewer'] as const) {
      await expect(
        lookupCompetitorGap({
          db: state.db,
          organizationId: 'org-a',
          callerRole: role,
          gapType: 'keyword_intersection',
          domainA: 'acmedental.example.com',
          domainB: 'competitor-one.example.com',
        })
      ).rejects.toThrow(ForbiddenRoleError);
    }

    // Also block forceRefresh for agency_analyst (only agency_super_admin allowed)
    await expect(
      lookupCompetitorGap({
        db: state.db,
        organizationId: 'org-a',
        callerRole: 'agency_analyst',
        forceRefresh: true,
        gapType: 'keyword_intersection',
        domainA: 'acmedental.example.com',
        domainB: 'competitor-one.example.com',
      })
    ).rejects.toThrow(ForbiddenRoleError);

    expect(state.ledger).toHaveLength(0);
  });

  it('4. Circuit Breaker Fallback: 3 consecutive OpenSERP CAPTCHA errors trip cb:openserp:google (6h) and route 4th request cleanly to Tier 3', async () => {
    const circuitStore = createMemoryCircuitStore();
    process.env.MOCK_OPENSERP_CAPTCHA = 'true';

    // 1st and 2nd failure increment counter
    await expect(
      searchOpenSerpGoogle({ query: 'dental implants', circuitStore })
    ).rejects.toThrow(/failed/i);
    await expect(
      searchOpenSerpGoogle({ query: 'dental implants', circuitStore })
    ).rejects.toThrow(/failed/i);

    // 3rd failure trips circuit breaker for 6h (21600s)
    await expect(
      searchOpenSerpGoogle({ query: 'dental implants', circuitStore })
    ).rejects.toThrow(CircuitOpenError);

    expect(circuitStore.store.get('cb:openserp:google')).toBe('open');
    expect(circuitStore.ttls.get('cb:openserp:google')).toBe(21_600);

    // 4th request via waterfall skips open OpenSERP breaker and falls back to Tier 3
    const state = createWaterfallFakeDb({ 'org-a': 500 });
    const res = await lookupSerpWithWaterfall({
      db: state.db,
      organizationId: 'org-a',
      callerRole: 'agency_analyst',
      query: 'dental implants austin',
      circuitStore,
    });

    expect(res.provider).toBe('serper');
    expect(res.data.length).toBeGreaterThan(0);

    // Also prove DataForSEO Standard Queue is available when circuit opens
    const dfsTasks = await postSerpStandardTasks([
      { keyword: 'dental implants austin', country: 'US', language: 'en', device: 'desktop', depth: 20 },
    ]);
    expect(dfsTasks.isSandbox).toBe(true);
    expect(dfsTasks.taskIds).toHaveLength(1);
  });

  it('5. Live Mode Guardrail: DATAFORSEO_ENV=live throws in NODE_ENV=test and dataforseo.ts contains zero SERP /live/ endpoints', () => {
    const prevEnv = process.env.DATAFORSEO_ENV;
    process.env.DATAFORSEO_ENV = 'live';
    expect(() => getDataForSeoBaseUrl()).toThrow(UnsafeEnvConfigError);
    process.env.DATAFORSEO_ENV = prevEnv;

    const dfsSource = readFileSync(
      resolve(process.cwd(), 'src/paid/dataforseo.ts'),
      'utf8'
    );
    expect(dfsSource).not.toMatch(/\/v3\/serp\/google\/organic\/live/);
  });

  it('6. Sidecar SSRF guard blocks internal Docker hosts and Crawl4AI extracts clean Markdown', async () => {
    await expect(
      validateHttpTargetUrl('http://crawl4ai:11235/crawl', { skipDnsLookup: true })
    ).rejects.toThrow(InvalidAuditTargetError);
    await expect(
      validateHttpTargetUrl('http://169.254.169.254/latest/meta-data/', {
        skipDnsLookup: true,
      })
    ).rejects.toThrow(InvalidAuditTargetError);

    const pages = await crawlPagesWithCrawl4Ai([
      'https://competitor-one.example.com/dental-implants-austin',
    ]);
    expect(pages).toHaveLength(1);
    expect(pages[0]?.h1Tags).toContain('Affordable Dental Implants in Austin');
    expect(pages[0]?.wordCount).toBeGreaterThan(10);
  });
});
