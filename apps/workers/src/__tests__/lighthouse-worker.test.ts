import { describe, expect, it } from 'vitest';
import type { Database } from '@seo/db';
import { auditIssues, auditRuns, gscDimensionDaily, lighthousePageScans, projects } from '@seo/db/schema';
import { pickLighthouseUrls, processLighthouseJob, type LighthouseRunner } from '../workers/lighthouse-worker.js';

const PROJECT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const DEFAULT_GSC_ROWS = [
  { page: 'https://acmedental.example.com/services', impressions: 500 },
  { page: 'https://acmedental.example.com/', impressions: 400 },
  { page: 'https://other-site.example.org/x', impressions: 300 },
  { page: 'https://acmedental.example.com/contact#top', impressions: 100 },
];

function fakeDb(fixtures: { gsc?: unknown[]; auditRuns?: unknown[]; auditIssues?: unknown[] } = {}) {
  const rowsFor = (table: unknown): unknown[] => {
    if (table === gscDimensionDaily) return fixtures.gsc ?? DEFAULT_GSC_ROWS;
    if (table === auditRuns) return fixtures.auditRuns ?? [];
    if (table === auditIssues) return fixtures.auditIssues ?? [];
    return [];
  };
  const inserted: Array<Record<string, unknown>> = [];
  const db = {
    select: () => ({
      from: (table: unknown) => {
        const chain = {
          where: () => {
            if (table === projects) {
              return Promise.resolve([{ id: PROJECT_ID, organizationId: 'org-a', domain: 'acmedental.example.com' }]);
            }
            return chain;
          },
          groupBy: () => chain,
          orderBy: () => chain,
          limit: () => Promise.resolve(rowsFor(table)),
        };
        return chain;
      },
    }),
    insert: (table: unknown) => ({
      values: async (v: Record<string, unknown>) => {
        if (table === lighthousePageScans) inserted.push(v);
      },
    }),
  } as unknown as Database;
  return { db, inserted };
}

describe('lighthouse worker', () => {
  it('scans the homepage plus top GSC pages on the same host, records failures, and closes Chrome', async () => {
    process.env.MOCK_SIDECARS = 'true';
    const scanned: string[] = [];
    let closed = false;
    const runner: LighthouseRunner = {
      async run(url) {
        scanned.push(url);
        if (url.endsWith('/contact')) throw new Error('Navigation timeout');
        return { performance: 72, accessibility: 95, bestPractices: 100, seo: 92, lcpMs: 3100, cls: 0.05, tbtMs: 240, opportunities: [{ id: 'unused-javascript', title: 'Reduce unused JavaScript', savingsMs: 900 }] };
      },
      async close() {
        closed = true;
      },
    };
    const { db, inserted } = fakeDb();
    const res = await processLighthouseJob(
      { type: 'lighthouse-site-scan', projectId: PROJECT_ID, organizationId: 'org-a', maxPages: 5 },
      { db, runner }
    );
    delete process.env.MOCK_SIDECARS;

    // Homepage once (deduped), other host skipped, fragment removed.
    expect(scanned).toEqual([
      'https://acmedental.example.com/',
      'https://acmedental.example.com/services',
      'https://acmedental.example.com/contact',
    ]);
    expect(res).toMatchObject({ scanned: 2, failed: 1 });
    expect(inserted.find((r) => r.status === 'error')?.errorMessage).toContain('Navigation timeout');
    expect(inserted[0]).toMatchObject({ performance: 72, cls: '0.050', status: 'ok' });
    expect(closed).toBe(true);
  });

  it('tops up from the latest completed crawl when GSC has no pages: same host, filtered, shallow first', async () => {
    const { db } = fakeDb({
      gsc: [],
      auditRuns: [{ id: 'run-1' }],
      auditIssues: [
        { url: 'https://acmedental.example.com/' },
        { url: 'https://www.acmedental.example.com/services/implants/pricing' },
        { url: 'https://acmedental.example.com/about' },
        { url: 'https://acmedental.example.com/search?q=teeth' },
        { url: 'https://acmedental.example.com/brochure.pdf' },
        { url: 'https://acmedental.example.com/images/hero.jpg' },
        { url: 'https://acmedental.example.com/sitemap.xml' },
        { url: 'https://acmedental.example.com/cart' },
        { url: 'https://acmedental.example.com/my-account/orders' },
        { url: 'https://acmedental.example.com/wp-admin/options.php' },
        { url: 'https://acmedental.example.com/blog/tag/whitening/' },
        { url: 'https://acmedental.example.com/blog/page/2' },
        { url: 'https://acmedental.example.com/faq#hours' },
        { url: 'https://other-site.example.org/about' },
        { url: 'https://acmedental.example.com/services/implants' },
        { url: 'https://acmedental.example.com/about/' },
        { url: 'https://acmedental.example.com/contact' },
        { url: 'not a url' },
      ],
    });
    const urls = await pickLighthouseUrls(db, PROJECT_ID, 'acmedental.example.com', 10);
    expect(urls).toEqual([
      'https://acmedental.example.com/',
      'https://acmedental.example.com/about',
      'https://acmedental.example.com/contact',
      'https://acmedental.example.com/services/implants',
      'https://www.acmedental.example.com/services/implants/pricing',
    ]);
    // maxPages still caps the list, homepage first.
    expect(await pickLighthouseUrls(db, PROJECT_ID, 'acmedental.example.com', 2)).toEqual([
      'https://acmedental.example.com/',
      'https://acmedental.example.com/about',
    ]);
  });

  it('only reads GSC when it already fills maxPages', async () => {
    const { db } = fakeDb({ auditRuns: [{ id: 'run-1' }], auditIssues: [{ url: 'https://acmedental.example.com/about' }] });
    expect(await pickLighthouseUrls(db, PROJECT_ID, 'acmedental.example.com', 2)).toEqual([
      'https://acmedental.example.com/',
      'https://acmedental.example.com/services',
    ]);
  });

  it('refuses a project from another organization', async () => {
    const { db } = fakeDb();
    await expect(
      processLighthouseJob({ type: 'lighthouse-site-scan', projectId: PROJECT_ID, organizationId: 'org-b' }, { db, runner: { run: async () => { throw new Error('x'); }, close: async () => {} } })
    ).rejects.toThrow('Project not found');
  });
});
