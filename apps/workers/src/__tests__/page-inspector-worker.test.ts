import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Database } from '@seo/db';
import { gscDimensionDaily, pageInspections, projects } from '@seo/db/schema';
import { isBlockedHost, processPageInspectJob, type PageVisitFacts, type PageVisitor } from '../workers/page-inspector-worker.js';

const PROJECT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function fakeDb() {
  const inserted: Array<Record<string, unknown>> = [];
  const db = {
    select: () => ({
      from: (table: unknown) => {
        const chain = {
          where: () => (table === projects ? Promise.resolve([{ id: PROJECT_ID, organizationId: 'org-a', domain: 'acme.example.com' }]) : chain),
          groupBy: () => chain,
          orderBy: () => chain,
          limit: () => (table === gscDimensionDaily ? Promise.resolve([]) : Promise.resolve([])),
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
  return { db, inserted };
}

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
