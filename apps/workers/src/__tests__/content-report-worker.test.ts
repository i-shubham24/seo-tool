import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '@seo/db';
import {
  apiUsageLedger,
  auditRuns,
  bingBacklinkSnapshots,
  clientReports,
  contentBriefs,
  ga4DailyMetrics,
  globalDomainCache,
  globalKeywordCache,
  globalPageScrapeCache,
  globalSerpCache,
  gscDailyMetrics,
  organization,
  projects,
  rankHistory,
  trackedKeywords,
} from '@seo/db/schema';
import { processContentJob } from '../workers/content-worker.js';
import {
  buildReportHtml,
  processReportJob,
  resolveSafeLogoDataUri,
  resolveSafeReportPdfPath,
} from '../workers/report-worker.js';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const REPORT_ID = '44444444-4444-4444-8444-444444444444';
const ORG_ID = 'org-a';

function createFakeWorkerDb() {
  const insertedBriefs: Array<Record<string, unknown>> = [];
  const updatedReports: Array<Record<string, unknown>> = [];
  const ledgerRows: Array<Record<string, unknown>> = [];

  const db = {
    select: () => ({
      from: (table: unknown) => {
        const chain = {
          where: () => chain,
          orderBy: () => chain,
          limit: () => {
            if (table === auditRuns) {
              return Promise.resolve([
                { healthScore: 86, geoScore: 78, criticalCount: 1, newIssuesCount: 1, fixedIssuesCount: 2 },
              ]);
            }
            if (table === bingBacklinkSnapshots) {
              return Promise.resolve([{ referringDomainsCount: 48 }]);
            }
            return Promise.resolve([]);
          },
          then: (resolve: (val: unknown) => void) => {
            if (table === organization) {
              resolve([
                {
                  id: ORG_ID,
                  name: 'Acme Dental <script>alert(1)</script>',
                  primaryColor: '#E85D3F',
                  whiteLabelLogoUrl: null,
                  monthlyApiBudgetCents: 500,
                },
              ]);
            } else if (table === projects) {
              resolve([
                {
                  id: PROJECT_ID,
                  organizationId: ORG_ID,
                  name: 'Acme Dental Main',
                  normalizedDomain: 'acmedental.example.com',
                },
              ]);
            } else if (
              table === globalSerpCache ||
              table === globalKeywordCache ||
              table === globalPageScrapeCache ||
              table === globalDomainCache ||
              table === trackedKeywords ||
              table === rankHistory
            ) {
              resolve([]);
            } else if (table === gscDailyMetrics) {
              resolve([{ clicks: 1200, impressions: 14000, weightedPos: 72000 }]);
            } else if (table === ga4DailyMetrics) {
              resolve([{ sessions: 850, engaged: 620, conversions: 24 }]);
            } else if (table === apiUsageLedger) {
              resolve([{ spent: 0 }]);
            } else {
              resolve([]);
            }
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
        if (table === contentBriefs) {
          insertedBriefs.push(vals);
          return {
            returning: () => Promise.resolve([{ id: 'brief-1' }]),
          };
        }
        return {
          onConflictDoUpdate: () => Promise.resolve(),
        };
      },
    }),
    update: (table: unknown) => ({
      set: (vals: Record<string, unknown>) => ({
        where: () => {
          if (table === clientReports) {
            updatedReports.push(vals);
          }
          return Promise.resolve();
        },
      }),
    }),
  } as unknown as Database;

  return { db, insertedBriefs, updatedReports, ledgerRows };
}

describe('content-worker & report-worker (Playwright PDF)', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'seo-reports-test-'));
    process.env.MOCK_SIDECARS = 'true';
    process.env.MOCK_PAID_PROVIDERS = 'true';
    process.env.MOCK_AI_PROVIDER = 'true';
    process.env.DATAFORSEO_ENV = 'sandbox';
  });

  afterEach(() => {
    delete process.env.MOCK_SIDECARS;
    delete process.env.MOCK_PAID_PROVIDERS;
    delete process.env.MOCK_AI_PROVIDER;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('content-worker runs waterfall + Crawl4AI + AI brief skill and logs LLM ledger row', async () => {
    const state = createFakeWorkerDb();

    const res = await processContentJob(
      {
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        userId: 'user-analyst',
        targetKeyword: 'dental implants austin',
        country: 'US',
        language: 'en',
      },
      { db: state.db }
    );

    expect(res.briefId).toBe('brief-1');
    expect(res.scrapedPagesCount).toBeGreaterThanOrEqual(2);
    expect(state.insertedBriefs).toHaveLength(1);
    expect(state.insertedBriefs[0]?.briefMarkdown).toContain('# Content Brief:');
    expect(state.ledgerRows.some((l) => l.queueMode === 'llm')).toBe(true);
  });

  it('report-worker generates a valid %PDF-1.x file via Playwright, escapes <script>, and defaults publishedToClient=false', async () => {
    const state = createFakeWorkerDb();

    const res = await processReportJob(
      {
        reportId: REPORT_ID,
        projectId: PROJECT_ID,
        organizationId: ORG_ID,
        userId: 'user-analyst',
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
      },
      { db: state.db, storageDir: tempDir }
    );

    expect(res.publishedToClient).toBe(false);
    expect(state.updatedReports).toHaveLength(1);
    expect(state.updatedReports[0]?.publishedToClient).toBe(false);

    const pdfBuf = readFileSync(res.pdfStoragePath);
    expect(pdfBuf.subarray(0, 7).toString('ascii')).toBe('%PDF-1.');
    expect(pdfBuf.byteLength).toBeGreaterThan(1000);

    // Verify XSS escaping & SSRF logo rejections
    const html = buildReportHtml({
      orgName: 'Acme <script>alert(1)</script>',
      primaryColor: '#E85D3F',
      logoDataUri: null,
      title: '<img src=x onerror=alert(1)>',
      aiExecutiveSummary: 'Safe text\n\n<script>evil()</script>',
      snapshot: {
        projectName: 'Site',
        domain: 'example.com',
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        gscDeltas: {
          clicks: 100,
          prevClicks: 90,
          clicksPctChange: 11.1,
          impressions: 1000,
          prevImpressions: 900,
          impressionsPctChange: 11.1,
          ctr: 10,
          prevCtr: 10,
          avgPosition: 5,
          prevAvgPosition: 6,
        },
        ga4Deltas: null,
        authority: { openPageRank: 4.5, prevOpenPageRank: null, bingReferringDomains: 12 },
        siteHealth: {
          healthScore: 85,
          prevHealthScore: 80,
          geoScore: 70,
          criticalCount: 0,
          newIssuesCount: 0,
          fixedIssuesCount: 2,
          cannibalizationCount: 0,
          decliningPagesCount: 0,
        },
        topRankingMovers: [],
      },
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');

    expect(await resolveSafeLogoDataUri('file:///etc/passwd')).toBeNull();
    expect(await resolveSafeLogoDataUri('javascript:alert(1)')).toBeNull();
    expect(() => resolveSafeReportPdfPath(tempDir, '../evil', REPORT_ID)).toThrow();
  }, 30_000);
});
