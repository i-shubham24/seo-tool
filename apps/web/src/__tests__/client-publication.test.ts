import { describe, expect, it, vi } from 'vitest';
import type { SiteHealthSummaryResponse } from '@/lib/site-health';

// Spec 14 unit checks: frozen summaries never look "running"; clients never see AI cost/model.

const rows = { current: [] as Array<Record<string, unknown>> };

vi.mock('@seo/db', () => ({
  withTenantContext: async (_ctx: unknown, fn: (tx: unknown) => unknown) => {
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'from', 'where', 'groupBy', 'limit']) chain[m] = () => chain;
    chain.orderBy = () => Promise.resolve(rows.current);
    return fn(chain);
  },
}));
vi.mock('@/lib/queues', () => ({ isPageInspectionRunning: async () => false }));
vi.mock('@/lib/analytics-visuals', () => ({ loadDbAnalyticsVisuals: vi.fn() }));
vi.mock('@/lib/cwv-logs', () => ({ loadCwvAndBotLogs: vi.fn() }));
vi.mock('@/lib/insights/load', () => ({ loadProjectInsights: vi.fn() }));
vi.mock('@/lib/pro-analytics', () => ({ loadProAnalytics: vi.fn() }));
vi.mock('@/lib/project-overview', () => ({ loadProjectOverview: vi.fn() }));
vi.mock('@/lib/site-health', () => ({ loadSiteHealthSummary: vi.fn() }));
vi.mock('@/lib/rbac', () => ({
  AuthError: class extends Error {
    constructor(public readonly status: number, message: string) {
      super(message);
    }
  },
}));

const { freezeHealthSummary, loadPublishedPageCheck } = await import('@/lib/client-publication');

const done = {
  id: 'run-done',
  completedAt: '2026-12-20T08:00:00.000Z',
  pagesCrawled: 39,
  healthScore: 84,
  geoScore: 70,
  criticalCount: 1,
  warningCount: 2,
  infoCount: 3,
  newIssuesCount: 0,
  fixedIssuesCount: 0,
  orphanPagesCount: 0,
  hasLlmsTxt: null,
};

function summary(latestRunStatus: SiteHealthSummaryResponse['latestRunStatus'], latest = done): SiteHealthSummaryResponse {
  return {
    project: { id: 'p', name: 'P', domain: 'p.example', normalizedDomain: 'p.example' },
    latestRunStatus,
    latestCompletedRun: latest,
    history: [latest],
    cwvSnapshot: null,
    categoryScores: {},
  };
}

describe('freezeHealthSummary', () => {
  it('replaces a running or failed newer audit with the last completed one', () => {
    for (const status of ['running', 'queued', 'failed']) {
      const frozen = freezeHealthSummary(
        summary({ id: 'run-new', status, errorMessage: 'x', createdAt: '2026-12-24T00:00:00.000Z', startedAt: null, completedAt: null })
      );
      expect(frozen.latestRunStatus).toMatchObject({ id: 'run-done', status: 'completed', errorMessage: null });
      expect(frozen.latestCompletedRun?.id).toBe('run-done');
    }
  });

  it('has no run status when nothing ever completed', () => {
    const s = summary(null, done);
    s.latestCompletedRun = null;
    expect(freezeHealthSummary(s).latestRunStatus).toBeNull();
  });
});

describe('loadPublishedPageCheck', () => {
  const ctx = { orgId: 'o', user: { id: 'u' }, role: 'client_viewer' } as never;
  const pub = { id: 'pub', projectId: 'p', pageCheckBatchId: 'b1' } as never;

  it('strips AI cost and model and hides raw error messages', async () => {
    rows.current = [
      {
        id: 'r1',
        url: 'https://p.example/',
        status: 'ok',
        errorMessage: null,
        score: 80,
        categoryScoresJson: {},
        issuesJson: [],
        metricsJson: {},
        screenshotMobile: null,
        screenshotDesktop: null,
        aiReviewJson: { status: 'ok', model: 'gemini-x', costMicroUsd: 2200, cached: false, review: { summary: 'good' } },
        inspectedAt: new Date('2026-12-24T10:00:00Z'),
      },
      {
        id: 'r2',
        url: 'https://p.example/x',
        status: 'error',
        errorMessage: 'net::ERR_NAME_NOT_RESOLVED at 10.0.0.5',
        score: null,
        categoryScoresJson: {},
        issuesJson: [],
        metricsJson: {},
        screenshotMobile: null,
        screenshotDesktop: null,
        aiReviewJson: { status: 'skipped', reason: 'The monthly budget for this client is used up.' },
        inspectedAt: new Date('2026-12-24T10:01:00Z'),
      },
    ];
    const out = await loadPublishedPageCheck(ctx, pub);
    expect(out[0]!.aiReviewJson).toEqual({ status: 'ok', review: { summary: 'good' } });
    expect(JSON.stringify(out)).not.toMatch(/gemini|costMicroUsd|budget|10\.0\.0\.5/);
    expect(out[1]!.errorMessage).toBe('This page could not be checked.');
    expect(out[1]!.aiReviewJson).toBeNull();
  });

  it('returns nothing when the publication has no Page check', async () => {
    expect(await loadPublishedPageCheck(ctx, { ...(pub as object), pageCheckBatchId: null } as never)).toEqual([]);
  });
});
