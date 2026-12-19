import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@seo/db';
import {
  apiUsageLedger,
  globalCompetitorGapCache,
  globalDomainCache,
} from '@seo/db/schema';
import { ForbiddenRoleError } from '../errors.js';
import {
  extractExternalLinksFromHtml,
  parseCommonCrawlNdjson,
} from '../free/commoncrawl.js';
import {
  lookupFreeBacklinkProfile,
  scanCompetitorBrokenLinks,
} from '../services/seo-lookups.js';

function createFakeBacklinkDb() {
  const domainCache = new Map<string, Record<string, unknown>>();
  const gapCache = new Map<string, Record<string, unknown>>();
  const ledger: Array<Record<string, unknown>> = [];

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          if (table === globalDomainCache) {
            return Promise.resolve(Array.from(domainCache.values()));
          }
          if (table === globalCompetitorGapCache) {
            return Promise.resolve(Array.from(gapCache.values()));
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
            if (table === globalDomainCache) {
              domainCache.set(String(vals.domainHash), {
                ...vals,
                fetchedAt: vals.fetchedAt ?? new Date(),
                expiresAt: vals.expiresAt ?? new Date(Date.now() + 86_400_000),
              });
            }
            if (table === globalCompetitorGapCache) {
              gapCache.set(String(vals.gapHash), {
                ...vals,
                fetchedAt: vals.fetchedAt ?? new Date(),
                expiresAt: vals.expiresAt ?? new Date(Date.now() + 86_400_000),
              });
            }
          },
        };
      },
    }),
  };

  return { db: db as unknown as Database, domainCache, gapCache, ledger };
}

describe('Phase 2B $0 Common Crawl & broken-link scanner', () => {
  afterEach(() => {
    delete process.env.MOCK_FREE_PROVIDERS;
    vi.restoreAllMocks();
  });

  it('parses Common Crawl CDX NDJSON lines safely and ignores invalid rows', () => {
    const raw = [
      JSON.stringify({ url: 'https://example.com/blog', mime: 'text/html', status: '200' }),
      'not-valid-json',
      JSON.stringify({ url: 'not-a-url', mime: 'text/html', status: '200' }),
      JSON.stringify({ url: 'https://example.com/resources', mime: 'text/html', status: '200' }),
    ].join('\n');

    const records = parseCommonCrawlNdjson(raw);
    expect(records).toHaveLength(2);
    expect(records[0]?.url).toBe('https://example.com/blog');
    expect(records[1]?.url).toBe('https://example.com/resources');
  });

  it('extracts deduplicated external HTTP/HTTPS anchor links while ignoring same-domain & mailto', () => {
    const html = `
      <a href="/about">Internal Relative</a>
      <a href="https://www.competitor.com/services">Same Domain</a>
      <a href="mailto:hi@competitor.com">Email</a>
      <a href="https://external-study.org/report#page=2"><span>2024 Study</span></a>
      <a href="https://external-study.org/report">Duplicate URL</a>
      <a href="https://partner.example.net/guide">Partner Guide</a>
    `;

    const links = extractExternalLinksFromHtml(
      html,
      'https://competitor.com/blog/links'
    );
    expect(links).toEqual([
      { url: 'https://external-study.org/report', anchorText: '2024 Study' },
      { url: 'https://partner.example.net/guide', anchorText: 'Partner Guide' },
    ]);
  });

  it('rejects client roles with ForbiddenRoleError on backlink scans', async () => {
    const { db } = createFakeBacklinkDb();
    await expect(
      scanCompetitorBrokenLinks({
        db,
        organizationId: 'org-a',
        projectId: 'proj-a1',
        userId: 'user-viewer',
        callerRole: 'client_viewer',
        clientDomain: 'acme.com',
        competitorDomain: 'rival.com',
      })
    ).rejects.toBeInstanceOf(ForbiddenRoleError);
  });

  it('runs Common Crawl footprint and broken-link scans at $0 and caches in Zone B', async () => {
    process.env.MOCK_FREE_PROVIDERS = 'true';
    const { db, ledger } = createFakeBacklinkDb();

    const profileRes = await lookupFreeBacklinkProfile({
      db,
      organizationId: 'org-a',
      projectId: 'proj-a1',
      userId: 'user-analyst',
      callerRole: 'agency_analyst',
      domain: 'acmedental.example.com',
    });
    expect(profileRes.provider).toBe('commoncrawl');
    expect(profileRes.estimatedCostMicroUsd).toBe(0);
    expect(profileRes.data.indexedUrlsSampleCount).toBeGreaterThan(0);

    const scan1 = await scanCompetitorBrokenLinks({
      db,
      organizationId: 'org-a',
      projectId: 'proj-a1',
      userId: 'user-analyst',
      callerRole: 'agency_analyst',
      clientDomain: 'acmedental.example.com',
      competitorDomain: 'rival.example.com',
    });
    expect(scan1.cacheHit).toBe(false);
    expect(scan1.provider).toBe('broken_link_scanner');
    expect(scan1.estimatedCostMicroUsd).toBe(0);
    expect(scan1.data.length).toBeGreaterThan(0);

    const scan2 = await scanCompetitorBrokenLinks({
      db,
      organizationId: 'org-b',
      projectId: 'proj-b1',
      userId: 'user-admin-b',
      callerRole: 'agency_super_admin',
      clientDomain: 'acmedental.example.com',
      competitorDomain: 'rival.example.com',
    });
    expect(scan2.cacheHit).toBe(true);
    expect(scan2.provider).toBe('cache');
    expect(scan2.estimatedCostMicroUsd).toBe(0);
    expect(ledger.every((l) => l.estimatedCostMicroUsd === 0)).toBe(true);
  });
});
