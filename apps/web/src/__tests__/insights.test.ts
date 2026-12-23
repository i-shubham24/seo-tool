import { describe, expect, it } from 'vitest';
import {
  deriveAudit,
  deriveDecliningPages,
  deriveDrift,
  deriveGeoCitations,
  deriveMonitoringGaps,
  derivePublishing,
  deriveSitemap,
  deriveSnippets,
  deriveTasks,
  deriveTrafficAnomaly,
  filterForAudience,
  sortInsights,
  type Insight,
} from '@/lib/insights/derive';

const now = new Date('2026-12-21T09:00:00Z');
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

describe('traffic anomaly', () => {
  const base = { recentAvgClicks: 20, baselineAvgClicks: 50, baselineDays: 21, recentDays: 7 };
  it('flags a statistically significant drop', () => {
    const [i] = deriveTrafficAnomaly({ ...base, clicksZScore: -2.8 }, now);
    expect(i).toMatchObject({ severity: 'critical', audience: 'all', title: 'Search clicks are down 60% this week' });
  });
  it('ignores normal variation and too little history', () => {
    expect(deriveTrafficAnomaly({ ...base, clicksZScore: -1 }, now)).toEqual([]);
    expect(deriveTrafficAnomaly({ ...base, clicksZScore: -3, baselineDays: 3 }, now)).toEqual([]);
  });
  it('reports a spike as positive', () => {
    const [i] = deriveTrafficAnomaly({ ...base, recentAvgClicks: 80, clicksZScore: 2 }, now);
    expect(i?.severity).toBe('positive');
  });
});

describe('declining pages', () => {
  it('needs a real baseline and a >20% drop', () => {
    const out = deriveDecliningPages(
      [
        { page: 'https://a.com/x', recentClicks: 5, prevClicks: 10, clickChangePct: -50 }, // tiny baseline
        { page: 'https://a.com/y', recentClicks: 30, prevClicks: 40, clickChangePct: -25 },
        { page: 'https://a.com/z', recentClicks: 10, prevClicks: 60, clickChangePct: -83 },
      ],
      now
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.title).toBe('2 pages lost more than 20% of clicks');
    expect(out[0]!.detail).toContain('/z');
  });
});

describe('audit', () => {
  const run = (o: Partial<Parameters<typeof deriveAudit>[0][number]>) => ({
    status: 'completed',
    healthScore: 80,
    criticalCount: 0,
    newIssuesCount: 0,
    fixedIssuesCount: 0,
    completedAt: now,
    createdAt: now,
    ...o,
  });
  it('reports a score drop', () => {
    const [i] = deriveAudit([run({ healthScore: 70, newIssuesCount: 4 }), run({ healthScore: 82 })], now);
    expect(i).toMatchObject({ kind: 'audit_score', severity: 'warning', title: 'Site health dropped 12 points to 70' });
  });
  it('reports improvement', () => {
    const [i] = deriveAudit([run({ healthScore: 90, fixedIssuesCount: 6 }), run({ healthScore: 80 })], now);
    expect(i?.severity).toBe('positive');
  });
  it('flags a failed run to the agency only', () => {
    const out = deriveAudit([run({ status: 'failed', healthScore: null, errorMessage: 'timeout' })], now);
    expect(out[0]).toMatchObject({ kind: 'audit_failed', audience: 'agency' });
  });
  it('is quiet when nothing notable changed', () => {
    expect(deriveAudit([run({ healthScore: 81 }), run({ healthScore: 80 })], now)).toEqual([]);
  });
  it('counts distinct problems like the fix list on a first audit', () => {
    const [i] = deriveAudit(
      [run({ healthScore: 79, criticalCount: 22, newIssuesCount: 637, distinctProblems: 33, distinctCritical: 3 })],
      now
    );
    expect(i?.title).toBe('Site health is 79/100 with 3 critical problems');
    expect(i?.detail).toBe('First full audit: 637 page-level findings. The fix list groups them into 33 problems.');
  });
});

describe('sitemap and drift (agency only)', () => {
  it('flags broken and removed URLs', () => {
    const out = deriveSitemap(
      {
        totalUrls: 100,
        addedUrls: [],
        removedUrls: ['https://a.com/old'],
        brokenSample: [{ url: 'https://a.com/gone', status: 404 }],
        checkedAt: now,
      },
      now
    );
    expect(out.map((i) => i.kind)).toEqual(['sitemap_broken', 'sitemap_removed']);
    expect(out.every((i) => i.audience === 'agency')).toBe(true);
  });
  it('counts drifted pages', () => {
    const out = deriveDrift(
      [
        { targetUrl: 'https://a.com/', driftDetected: true, findings: 2, lastCheckedAt: daysAgo(1) },
        { targetUrl: 'https://a.com/b', driftDetected: false, findings: 0, lastCheckedAt: now },
      ],
      now
    );
    expect(out[0]?.title).toBe('SEO tags changed on 1 page');
  });
});

describe('AI citations', () => {
  it('detects lost and gained mentions per prompt and engine', () => {
    const r = (monitorId: string, engine: string, brandMentioned: boolean, d: number) => ({
      monitorId,
      promptText: `prompt ${monitorId}`,
      engine,
      brandMentioned,
      checkedAt: daysAgo(d),
    });
    const out = deriveGeoCitations(
      [r('m1', 'gemini', true, 8), r('m1', 'gemini', false, 1), r('m2', 'google_aio', false, 8), r('m2', 'google_aio', true, 1), r('m3', 'gemini', true, 1)],
      now
    );
    expect(out.map((i) => i.kind)).toEqual(['ai_citation_lost', 'ai_citation_gained']);
    expect(out[0]!.detail).toContain('Gemini');
  });
});

describe('snippets', () => {
  it('uses only the latest snapshot per query', () => {
    const out = deriveSnippets(
      [
        { query: 'q1', competitorOwnerDomain: 'rival.com', clientOwnsSnippet: false, capturedAt: daysAgo(5) },
        { query: 'q1', competitorOwnerDomain: null, clientOwnsSnippet: true, capturedAt: daysAgo(1) },
        { query: 'q2', competitorOwnerDomain: 'rival.com', clientOwnsSnippet: false, capturedAt: daysAgo(1) },
      ],
      now
    );
    expect(out[0]?.title).toBe('Competitors own the featured snippet for 1 query');
  });
});

describe('tasks and publishing', () => {
  const t = (o: Partial<Parameters<typeof deriveTasks>[0][number]>) => ({
    id: 'x',
    title: 'Fix title',
    status: 'todo',
    source: 'manual',
    approvalStatus: 'pending',
    hasPublishPayload: false,
    clientVisible: true,
    createdAt: now,
    updatedAt: now,
    ...o,
  });
  it('surfaces approvals and autopilot decay tasks', () => {
    const out = deriveTasks(
      [
        t({ approvalStatus: 'changes_requested' }),
        t({ approvalStatus: 'approved', hasPublishPayload: true }),
        t({ hasPublishPayload: true }),
        t({ source: 'content_decay', createdAt: daysAgo(2) }),
        t({ source: 'content_decay', createdAt: daysAgo(30) }),
        t({ status: 'done', approvalStatus: 'changes_requested' }),
      ],
      now
    );
    expect(out.map((i) => i.kind)).toEqual([
      'approval_changes_requested',
      'approval_ready',
      'approval_awaiting',
      'decay_tasks',
    ]);
    expect(out.find((i) => i.kind === 'decay_tasks')?.title).toBe('Autopilot created 1 content refresh task');
  });
  it('separates failed (agency) from published (everyone)', () => {
    const out = derivePublishing(
      [
        { targetUrl: 'https://a.com/p', status: 'published', errorMessage: null, createdAt: now },
        { targetUrl: 'https://a.com/q', status: 'failed', errorMessage: 'auth', createdAt: now },
      ],
      now
    );
    expect(out.map((i) => [i.kind, i.audience])).toEqual([
      ['cms_failed', 'agency'],
      ['cms_published', 'all'],
    ]);
  });
});

describe('ordering and audience', () => {
  const mk = (id: string, severity: Insight['severity'], audience: Insight['audience'], d: number): Insight => ({
    id,
    kind: 'audit_score',
    severity,
    audience,
    title: id,
    section: '',
    occurredAt: daysAgo(d).toISOString(),
  });
  it('sorts by severity, then most recent', () => {
    const sorted = sortInsights([mk('info', 'info', 'all', 0), mk('crit-old', 'critical', 'all', 5), mk('crit-new', 'critical', 'all', 1), mk('pos', 'positive', 'all', 0)]);
    expect(sorted.map((i) => i.id)).toEqual(['crit-new', 'crit-old', 'pos', 'info']);
  });
  it('never gives agency-only items to clients', () => {
    const items = [mk('a', 'critical', 'agency', 0), mk('b', 'info', 'all', 0)];
    expect(filterForAudience(items, false).map((i) => i.id)).toEqual(['b']);
    expect(filterForAudience(items, true)).toHaveLength(2);
  });
});

describe('monitoring gaps', () => {
  it('lists what is not monitored so an empty feed is never misleading', () => {
    const [i] = deriveMonitoringGaps(
      { hasCompletedAudit: false, geoPromptCount: 0, sitemapWatcherOn: true, driftBaselineCount: 2 },
      now
    );
    expect(i).toMatchObject({ audience: 'agency', title: 'Monitoring is incomplete: 2 of 4 checks not set up' });
    expect(i!.detail).toMatch(/^No site audit has run, no AI answer prompts are tracked\./);
  });
  it('disappears once everything is monitored', () => {
    expect(
      deriveMonitoringGaps({ hasCompletedAudit: true, geoPromptCount: 3, sitemapWatcherOn: true, driftBaselineCount: 1 }, now)
    ).toEqual([]);
  });
});
