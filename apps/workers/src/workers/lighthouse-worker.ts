import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getAdminDb, type Database } from '@seo/db';
import { auditIssues, auditRuns, gscDimensionDaily, lighthousePageScans, projects } from '@seo/db/schema';
import { validateHttpTargetUrl } from '@seo/providers';

/**
 * Full-site Lighthouse (the Unlighthouse approach, self-hosted): run Google Lighthouse
 * on the site's most important pages — ranked by Search Console impressions — with the
 * Playwright Chromium already in the workers image. $0, no PageSpeed API quota.
 */
export const LighthouseJobSchema = z.object({
  type: z.literal('lighthouse-site-scan'),
  projectId: z.string().uuid(),
  organizationId: z.string().min(1),
  maxPages: z.number().int().min(1).max(30).default(15),
  formFactor: z.enum(['mobile', 'desktop']).default('mobile'),
});
export type LighthouseJob = z.infer<typeof LighthouseJobSchema>;

export interface LighthouseRunner {
  run(url: string, formFactor: 'mobile' | 'desktop'): Promise<LighthousePageResult>;
  close(): Promise<void>;
}

export interface LighthousePageResult {
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
  opportunities: Array<{ id: string; title: string; savingsMs: number }>;
}

const pct = (score: number | null | undefined) => (typeof score === 'number' ? Math.round(score * 100) : null);

/** Real runner: one Chromium for the whole batch, pages scanned sequentially. */
export async function createChromeLighthouseRunner(): Promise<LighthouseRunner> {
  const [{ default: lighthouse }, chromeLauncher, { chromium }] = await Promise.all([
    import('lighthouse'),
    import('chrome-launcher'),
    import('playwright'),
  ]);
  const chrome = await chromeLauncher.launch({
    chromePath: chromium.executablePath(),
    chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run'],
  });
  return {
    async run(url, formFactor) {
      const result = await lighthouse(
        url,
        { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'] },
        formFactor === 'desktop'
          ? {
              extends: 'lighthouse:default',
              settings: {
                formFactor: 'desktop',
                screenEmulation: { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false },
                throttling: { rttMs: 40, throughputKbps: 10240, cpuSlowdownMultiplier: 1, requestLatencyMs: 0, downloadThroughputKbps: 0, uploadThroughputKbps: 0 },
              },
            }
          : undefined
      );
      const lhr = result?.lhr;
      if (!lhr) throw new Error('Lighthouse returned no report');
      if (lhr.runtimeError) throw new Error(lhr.runtimeError.message);
      const audit = (id: string) => lhr.audits[id];
      const opportunities = Object.values(lhr.audits)
        .filter((a) => a.details?.type === 'opportunity' && typeof a.score === 'number' && a.score < 0.9)
        .map((a) => ({
          id: a.id,
          title: a.title,
          savingsMs: Math.round(Number((a.details as { overallSavingsMs?: number }).overallSavingsMs ?? 0)),
        }))
        .filter((o) => o.savingsMs > 0)
        .sort((x, y) => y.savingsMs - x.savingsMs)
        .slice(0, 5);
      return {
        performance: pct(lhr.categories.performance?.score),
        accessibility: pct(lhr.categories.accessibility?.score),
        bestPractices: pct(lhr.categories['best-practices']?.score),
        seo: pct(lhr.categories.seo?.score),
        lcpMs: audit('largest-contentful-paint')?.numericValue !== undefined ? Math.round(audit('largest-contentful-paint')!.numericValue!) : null,
        cls: audit('cumulative-layout-shift')?.numericValue ?? null,
        tbtMs: audit('total-blocking-time')?.numericValue !== undefined ? Math.round(audit('total-blocking-time')!.numericValue!) : null,
        opportunities,
      };
    },
    async close() {
      chrome.kill();
    },
  };
}

const SKIP_EXTENSIONS =
  /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|xml|rss|atom|txt|json|csv|js|mjs|css|map|zip|gz|rar|7z|mp3|mp4|m4a|mov|avi|webm|wav|woff2?|ttf|eot|otf|docx?|xlsx?|pptx?|exe|dmg)$/i;
const SKIP_PATHS = [
  /^\/(cart|basket|checkout|account|my-account|login|log-in|signin|sign-in|signup|sign-up|register|logout|wp-admin|wp-login\.php|wp-json|wp-content|wp-includes|cgi-bin|feed|search)(\/|$)/i,
  /\/(tag|tags|author|feed)\//i,
  /\/page\/\d+\/?$/i,
];

/**
 * Crawl pages worth scanning from a raw audit URL list: same host (www ignored), no query
 * strings/fragments/files/utility paths, shallowest paths first.
 */
export function rankCrawlUrls(rawUrls: string[], host: string): string[] {
  const picked: Array<{ url: string; depth: number; len: number }> = [];
  for (const raw of rawUrls) {
    // Absolute http(s) page URLs only — audit issues can also carry site-level or junk values.
    if (!/^https?:\/\/[^\s#]+$/i.test(raw ?? '')) continue;
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      continue;
    }
    if (u.hostname.replace(/^www\./, '') !== host) continue;
    if (u.search) continue;
    if (SKIP_EXTENSIONS.test(u.pathname)) continue;
    if (SKIP_PATHS.some((re) => re.test(u.pathname))) continue;
    const depth = u.pathname.split('/').filter(Boolean).length;
    picked.push({ url: u.toString(), depth, len: u.pathname.length });
  }
  picked.sort((a, b) => a.depth - b.depth || a.len - b.len || a.url.localeCompare(b.url));
  return picked.map((p) => p.url);
}

/**
 * Pages to scan: homepage first, then the site's pages with the most GSC impressions (28 days),
 * topped up from the latest completed site-audit crawl when GSC has too few (or no) pages.
 */
export async function pickLighthouseUrls(db: Database, projectId: string, domain: string, maxPages: number): Promise<string[]> {
  const since = new Date(Date.now() - 28 * 86_400_000).toISOString().slice(0, 10);
  const rows = await db
    .select({ page: gscDimensionDaily.dimensionValue, impressions: sql<number>`SUM(${gscDimensionDaily.impressions})` })
    .from(gscDimensionDaily)
    .where(
      and(
        eq(gscDimensionDaily.projectId, projectId),
        eq(gscDimensionDaily.dimension, 'page'),
        gte(gscDimensionDaily.metricDate, since)
      )
    )
    .groupBy(gscDimensionDaily.dimensionValue)
    .orderBy(desc(sql`SUM(${gscDimensionDaily.impressions})`))
    .limit(maxPages * 2);

  const host = domain.replace(/^www\./, '');
  // Use the origin Google actually indexes (www or not) so the homepage isn't a redirect.
  const indexedOrigin = rows
    .map((r) => {
      try {
        return new URL(r.page);
      } catch {
        return null;
      }
    })
    .find((u) => u && u.hostname.replace(/^www\./, '') === host)?.origin;
  const urls = [`${indexedOrigin ?? `https://${domain}`}/`];
  const sameUrl = (a: string, b: string) =>
    a.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') === b.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
  for (const r of rows) {
    try {
      const u = new URL(r.page);
      if (u.hostname.replace(/^www\./, '') !== host) continue;
      u.hash = '';
      const s = u.toString();
      if (!urls.some((x) => sameUrl(x, s))) urls.push(s);
    } catch {
      // skip malformed
    }
    if (urls.length >= maxPages) break;
  }

  if (urls.length < maxPages) {
    const [run] = await db
      .select({ id: auditRuns.id })
      .from(auditRuns)
      .where(and(eq(auditRuns.projectId, projectId), eq(auditRuns.status, 'completed')))
      .orderBy(desc(auditRuns.completedAt))
      .limit(1);
    if (run) {
      const crawled = await db
        .select({ url: auditIssues.url })
        .from(auditIssues)
        .where(eq(auditIssues.auditRunId, run.id))
        .groupBy(auditIssues.url)
        .orderBy(sql`length(${auditIssues.url})`)
        .limit(500);
      for (const s of rankCrawlUrls(crawled.map((r) => r.url), host)) {
        if (urls.length >= maxPages) break;
        if (!urls.some((x) => sameUrl(x, s))) urls.push(s);
      }
    }
  }
  return urls.slice(0, maxPages);
}

export async function processLighthouseJob(
  raw: unknown,
  deps: { db?: Database; runner?: LighthouseRunner } = {}
): Promise<{ batchId: string; scanned: number; failed: number }> {
  const job = LighthouseJobSchema.parse(raw);
  const db = deps.db ?? getAdminDb();
  const [project] = await db
    .select({ id: projects.id, organizationId: projects.organizationId, domain: projects.normalizedDomain })
    .from(projects)
    .where(eq(projects.id, job.projectId));
  if (!project || project.organizationId !== job.organizationId) throw new Error('Project not found');

  const urls = await pickLighthouseUrls(db, project.id, project.domain, job.maxPages);
  const runner = deps.runner ?? (await createChromeLighthouseRunner());
  const batchId = randomUUID();
  let scanned = 0;
  let failed = 0;
  try {
    for (const url of urls) {
      try {
        const safe = await validateHttpTargetUrl(url);
        const r = await runner.run(safe, job.formFactor);
        await db.insert(lighthousePageScans).values({
          organizationId: project.organizationId,
          projectId: project.id,
          batchId,
          url: safe,
          formFactor: job.formFactor,
          status: 'ok',
          performance: r.performance,
          accessibility: r.accessibility,
          bestPractices: r.bestPractices,
          seo: r.seo,
          lcpMs: r.lcpMs,
          cls: r.cls !== null ? r.cls.toFixed(3) : null,
          tbtMs: r.tbtMs,
          opportunitiesJson: r.opportunities,
        });
        scanned += 1;
      } catch (err) {
        failed += 1;
        await db.insert(lighthousePageScans).values({
          organizationId: project.organizationId,
          projectId: project.id,
          batchId,
          url,
          formFactor: job.formFactor,
          status: 'error',
          errorMessage: (err as Error).message.slice(0, 500),
        });
      }
    }
  } finally {
    await runner.close();
  }
  return { batchId, scanned, failed };
}
