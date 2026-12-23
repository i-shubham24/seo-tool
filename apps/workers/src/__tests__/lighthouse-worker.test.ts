import { describe, expect, it } from 'vitest';
import type { Database } from '@seo/db';
import { gscDimensionDaily, lighthousePageScans, projects } from '@seo/db/schema';
import { processLighthouseJob, type LighthouseRunner } from '../workers/lighthouse-worker.js';

const PROJECT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function fakeDb() {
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
          limit: () =>
            table === gscDimensionDaily
              ? Promise.resolve([
                  { page: 'https://acmedental.example.com/services', impressions: 500 },
                  { page: 'https://acmedental.example.com/', impressions: 400 },
                  { page: 'https://other-site.example.org/x', impressions: 300 },
                  { page: 'https://acmedental.example.com/contact#top', impressions: 100 },
                ])
              : Promise.resolve([]),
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

  it('refuses a project from another organization', async () => {
    const { db } = fakeDb();
    await expect(
      processLighthouseJob({ type: 'lighthouse-site-scan', projectId: PROJECT_ID, organizationId: 'org-b' }, { db, runner: { run: async () => { throw new Error('x'); }, close: async () => {} } })
    ).rejects.toThrow('Project not found');
  });
});
