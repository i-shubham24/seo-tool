import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AiBudgetExceededError } from '@seo/ai';
import type { Database } from '@seo/db';
import { gscDimensionDaily, pageInspections, projects } from '@seo/db/schema';
import { isBlockedHost, processPageInspectJob, type PageVisitFacts, type PageVisitor, pruneOldBatches } from '../workers/page-inspector-worker.js';

const PROJECT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function fakeDb(previousAi: unknown[] = []) {
  const inserted: Array<Record<string, unknown>> = [];
  const completed: Array<Record<string, unknown>> = [];
  const db = {
    update: (table: unknown) => ({
      set: (v: Record<string, unknown>) => ({
        where: async () => {
          if (table === pageInspections) completed.push(v);
        },
      }),
    }),
    select: () => ({
      from: (table: unknown) => {
        const chain = {
          where: () =>
            table === projects
              ? Promise.resolve([{ id: PROJECT_ID, organizationId: 'org-a', domain: 'acme.example.com', language: 'en', country: 'AU' }])
              : chain,
          groupBy: () => chain,
          orderBy: () => chain,
          limit: () => Promise.resolve(table === pageInspections ? previousAi : table === gscDimensionDaily ? [] : []),
        };
        return chain;
      },
    }),
    insert: (table: unknown) => ({
      values: async (v: Record<string, unknown>) => {
        if (table === pageInspections) inserted.push(v);
      },
    }),
  } as unknown as Database;
  return { db, inserted, completed };
}

let fakeDbCompleted: (db?: unknown) => boolean = () => false;

function facts(url: string, device: 'mobile' | 'desktop'): PageVisitFacts {
  return {
    finalUrl: url,
    title: 'Contact Acme',
    h1: 'Contact us',
    images: [
      { src: 'https://acme.example.com/IMG_0001.jpg', alt: null, naturalWidth: 400, naturalHeight: 300, renderedWidth: 400, renderedHeight: 300, hasDimensionAttrs: true, decorative: false, bytes: 20_000 },
    ],
    layout: { viewportWidth: device === 'mobile' ? 390 : 1366, documentWidth: device === 'mobile' ? 480 : 1366, overflowingElements: ['table'], smallTapTargets: [], clippedText: [] },
    speed: { cls: 0.01, longTasksDuringScroll: 0, longestTaskMs: 0, domNodes: 500, firstContentfulPaintMs: 900 },
    impeccable: device === 'desktop' ? [{ antipattern: 'low-contrast', name: 'Low contrast text', severity: 'warning' }] : null,
    screenshot: Buffer.from('jpeg'),
    firstScreen: Buffer.from('first'),
    metaDescription: 'Contact Acme',
    headings: ['Opening hours'],
    mainText: 'We pride ourselves on world-class service for every customer in the region. Call us today to book a visit. Teh team answers every call fast and friendly.',
  };
}

describe('page inspector worker', () => {
  it('blocks private and internal hosts for sub-resources', () => {
    for (const h of ['localhost', 'postgres', '127.0.0.1', '10.0.0.5', '192.168.1.1', '172.20.0.3', '169.254.169.254', '[::1]', 'api.internal']) {
      expect(isBlockedHost(h)).toBe(true);
    }
    expect(isBlockedHost('cdn.shopify.com')).toBe(false);
    expect(isBlockedHost('8.8.8.8')).toBe(false);
  });

  it('inspects the homepage plus discovered links on both devices, stores screenshots, merges issues and closes the browser', async () => {
    process.env.MOCK_SIDECARS = 'true';
    const dir = await mkdtemp(path.join(os.tmpdir(), 'insp-'));
    const visits: string[] = [];
    let closed = false;
    const visitor: PageVisitor = {
      async visit(url, device) {
        visits.push(`${device}:${url}`);
        if (url.endsWith('/broken')) throw new Error('The page answered HTTP 500');
        return facts(url, device);
      },
      async discoverLinks() {
        return ['https://acme.example.com/contact', 'https://acme.example.com/broken', 'https://acme.example.com/'];
      },
      async close() {
        closed = true;
      },
    };
    const { db, inserted } = fakeDb();
    try {
      const res = await processPageInspectJob({ type: 'page-inspect', projectId: PROJECT_ID, organizationId: 'org-a', maxPages: 3 }, { db, visitor, storageDir: dir });
      expect(res).toMatchObject({ inspected: 2, failed: 1 });
      expect(visits.filter((v) => v.startsWith('mobile:'))).toEqual([
        'mobile:https://acme.example.com/',
        'mobile:https://acme.example.com/contact',
        'mobile:https://acme.example.com/broken',
      ]);
      const contact = inserted.find((r) => String(r.url).endsWith('/contact'))!;
      const rules = (contact.issuesJson as Array<{ rule: string; devices: string[] }>).map((i) => i.rule);
      expect(rules).toEqual(expect.arrayContaining(['image-missing-alt', 'horizontal-scroll', 'design-low-contrast']));
      expect(contact.screenshotMobile).toMatch(/^inspections\/.+\/1-mobile\.jpg$/);
      expect(typeof contact.score).toBe('number');
      expect(inserted.find((r) => r.status === 'error')?.errorMessage).toContain('HTTP 500');
      const batches = await readdir(path.join(dir, 'inspections', PROJECT_ID));
      expect(batches).toHaveLength(1);
      expect(closed).toBe(true);
    } finally {
      delete process.env.MOCK_SIDECARS;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('runs the AI review when asked, reuses cached reviews and stops when the budget is used up', async () => {
    process.env.MOCK_SIDECARS = 'true';
    const dir = await mkdtemp(path.join(os.tmpdir(), 'insp-ai-'));
    const visitor: PageVisitor = {
      visit: async (url, device) => facts(url, device),
      discoverLinks: async () => ['https://acme.example.com/contact', 'https://acme.example.com/about'],
      close: async () => {},
    };
    const review = {
      summary: 'ok',
      writing: [{ severity: 'warning' as const, title: 'Generic opening', fix: 'Be specific', quote: null }],
      visual: [],
      suggestions: { title: 'Contact Acme | Acme', metaDescription: null, h1: null, slug: null, altTexts: [] },
    };
    try {
      // 1. Fresh reviews; the reviewer sees text, screenshots and the issues already found.
      let calls = 0;
      const seenScreens: number[] = [];
      const fake = fakeDb();
      const { db, inserted } = fake;
      fakeDbCompleted = () => fake.completed.length === 1 && fake.completed[0]!.batchCompletedAt instanceof Date;
      const res = await processPageInspectJob(
        { type: 'page-inspect', projectId: PROJECT_ID, organizationId: 'org-a', maxPages: 2, aiReview: true },
        {
          db,
          visitor,
          storageDir: dir,
          grammar: async () => [
            { kind: 'spelling', message: 'typo', context: 'Teh team', suggestions: ['The'] },
            { kind: 'grammar', message: 'x', context: 'Call us', suggestions: [] },
          ],
          aiReviewer: async (input) => {
            calls += 1;
            seenScreens.push(input.screenshots.length);
            expect(input.alreadyFound.length).toBeGreaterThan(0);
            return { output: review, modelId: 'gemini-test', estimatedCostMicroUsd: 3000 };
          },
        }
      );
      expect(res.aiReviewed).toBe(2);
      // The finished batch is marked complete so it can be published (spec 14).
      expect(fakeDbCompleted(db)).toBe(true);
      expect(calls).toBe(2);
      expect(seenScreens).toEqual([2, 2]);
      const row = inserted[0]!;
      expect(row.aiReviewJson).toMatchObject({ status: 'ok', model: 'gemini-test', cached: false });
      expect(typeof row.contentHash).toBe('string');
      const rules = (row.issuesJson as Array<{ rule: string }>).map((i) => i.rule);
      expect(rules).toEqual(expect.arrayContaining(['writing-stock-phrases', 'writing-grammar']));

      // 2. A matching earlier review is reused at no cost.
      const cachedDb = fakeDb([{ ai: { status: 'ok', model: 'gemini-test', costMicroUsd: 3000, cached: false, review } }]);
      let cachedCalls = 0;
      await processPageInspectJob(
        { type: 'page-inspect', projectId: PROJECT_ID, organizationId: 'org-a', maxPages: 1, aiReview: true },
        { db: cachedDb.db, visitor, storageDir: dir, grammar: async () => [], aiReviewer: async () => { cachedCalls += 1; throw new Error('should not run'); } }
      );
      expect(cachedCalls).toBe(0);
      expect(cachedDb.inserted[0]!.aiReviewJson).toMatchObject({ status: 'ok', cached: true, costMicroUsd: 0 });

      // 3. Budget used up: the first call fails, the rest of the batch is skipped without calling again.
      const budgetDb = fakeDb();
      let budgetCalls = 0;
      await processPageInspectJob(
        { type: 'page-inspect', projectId: PROJECT_ID, organizationId: 'org-a', maxPages: 3, aiReview: true },
        { db: budgetDb.db, visitor, storageDir: dir, grammar: async () => [], aiReviewer: async () => { budgetCalls += 1; throw new AiBudgetExceededError('org-a', 0); } }
      );
      expect(budgetCalls).toBe(1);
      expect(budgetDb.inserted.every((r) => (r.aiReviewJson as { status: string }).status === 'skipped')).toBe(true);
    } finally {
      delete process.env.MOCK_SIDECARS;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not call the AI reviewer unless asked', async () => {
    process.env.MOCK_SIDECARS = 'true';
    const dir = await mkdtemp(path.join(os.tmpdir(), 'insp-noai-'));
    const { db, inserted } = fakeDb();
    try {
      await processPageInspectJob(
        { type: 'page-inspect', projectId: PROJECT_ID, organizationId: 'org-a', maxPages: 1 },
        {
          db,
          visitor: { visit: async (u, d) => facts(u, d), discoverLinks: async () => [], close: async () => {} },
          storageDir: dir,
          grammar: async () => [],
          aiReviewer: async () => { throw new Error('must not be called'); },
        }
      );
      expect(inserted[0]!.aiReviewJson).toBeNull();
    } finally {
      delete process.env.MOCK_SIDECARS;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses a project from another organization', async () => {
    const { db } = fakeDb();
    await expect(
      processPageInspectJob(
        { type: 'page-inspect', projectId: PROJECT_ID, organizationId: 'org-b' },
        { db, visitor: { visit: async () => facts('', 'mobile'), discoverLinks: async () => [], close: async () => {} } }
      )
    ).rejects.toThrow('Project not found');
  });
});

describe('screenshot pruning', () => {
  it('keeps the 3 newest runs plus the run published to the client', async () => {
    const { mkdir, readdir, utimes } = await import('node:fs/promises');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'insp-prune-'));
    try {
      const names = ['b-oldest', 'b-published', 'b-3', 'b-4', 'b-newest'];
      for (const [i, n] of names.entries()) {
        await mkdir(path.join(dir, n));
        const t = new Date(Date.UTC(2026, 11, 1 + i));
        await utimes(path.join(dir, n), t, t);
      }
      await pruneOldBatches(dir, new Set(['b-published']));
      expect((await readdir(dir)).sort()).toEqual(['b-3', 'b-4', 'b-newest', 'b-published']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
