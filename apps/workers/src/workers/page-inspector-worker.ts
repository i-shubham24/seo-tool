/// <reference lib="dom" />
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { and, desc, eq, sql } from 'drizzle-orm';
import { AiBudgetExceededError, AiConfigError, pageReviewCacheKey, runPageAiReview, type PageAiReview, type PageAiReviewInput } from '@seo/ai';
import { z } from 'zod';
import { getAdminDb, type Database } from '@seo/db';
import { clientPublications, pageInspections, projects } from '@seo/db/schema';
import {
  analyzeGrammar,
  analyzeImages,
  analyzeWriting,
  checkGrammar,
  imageBaseName,
  languageToolUrl,
  languageVariant,
  analyzeLayout,
  analyzeSlug,
  analyzeSpeed,
  mapImpeccableFindings,
  mergeDeviceIssues,
  scoreInspection,
  validateHttpTargetUrl,
  type GrammarFact,
  type ImageFact,
  type InspectorDevice,
  type InspectorIssue,
  type LayoutFact,
  type SpeedFact,
} from '@seo/providers';
import { createDbBudgetChecker, createDbLedgerWriter } from '../ai-ledger.js';
import { pickLighthouseUrls } from './lighthouse-worker.js';

/**
 * Page Inspector (spec 13, phase 1): visits each page in the workers' Chromium on a
 * phone-sized and a desktop-sized screen, collects image / layout / speed facts,
 * takes screenshots and runs the Impeccable design detector (Apache-2.0) on the open
 * page through Chrome DevTools. No AI, no paid API: $0 per run.
 */
export const PageInspectJobSchema = z.object({
  type: z.literal('page-inspect'),
  projectId: z.string().uuid(),
  organizationId: z.string().min(1),
  maxPages: z.number().int().min(1).max(25).default(10),
  /** Phase 2: ask the AI model to review writing and screenshots (budget-gated, logged). */
  aiReview: z.boolean().default(false),
});
export type PageInspectJob = z.infer<typeof PageInspectJobSchema>;

export interface PageVisitFacts {
  finalUrl: string;
  title: string;
  h1: string;
  images: ImageFact[];
  layout: LayoutFact;
  speed: SpeedFact;
  /** Raw Impeccable JSON findings, or null when the detector could not run. */
  impeccable: unknown[] | null;
  screenshot: Buffer | null;
  /** First screen only (viewport), sent to the AI review. */
  firstScreen: Buffer | null;
  metaDescription: string;
  headings: string[];
  /** Main visible text, navigation/header/footer removed. */
  mainText: string;
}

export interface PageVisitor {
  visit(url: string, device: InspectorDevice): Promise<PageVisitFacts>;
  discoverLinks(url: string, limit: number): Promise<string[]>;
  close(): Promise<void>;
}

const VIEWPORTS: Record<InspectorDevice, { width: number; height: number }> = {
  mobile: { width: 390, height: 844 },
  desktop: { width: 1366, height: 900 },
};
const MAX_SCREENSHOT_HEIGHT = 6000;
const KEEP_BATCHES = 3;

/** Hosts a public page must never make the server fetch (SSRF guard for sub-resources). */
export function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes('.') && !h.includes(':')) return true; // docker service names, localhost
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local')) return true;
  if (/^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return true;
  if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  return false;
}

/** Runs in the page: collects every fact the rules need. Kept as a string-free function for Playwright. */
function collectFactsInPage(): Omit<PageVisitFacts, 'impeccable' | 'screenshot' | 'firstScreen' | 'finalUrl'> {
  const w = window as unknown as { __insp?: { cls: number; long: Array<{ start: number; duration: number }>; scrollStart: number } };
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const label = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    if (el.id) return `${tag}#${el.id}`;
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30);
    return `${tag}${cls ? `.${cls}` : ''}${text ? ` "${text}"` : ''}`;
  };
  const isVisible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05;
  };
  const sizes = new Map(
    (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).map((e) => [e.name, e.encodedBodySize || e.transferSize || 0])
  );

  const images = Array.from(document.images)
    .filter(isVisible)
    .slice(0, 150)
    .map((img) => {
      const r = img.getBoundingClientRect();
      const src = img.currentSrc || img.src;
      const alt = img.getAttribute('alt');
      return {
        src,
        alt,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        renderedWidth: Math.round(r.width),
        renderedHeight: Math.round(r.height),
        hasDimensionAttrs: (img.hasAttribute('width') && img.hasAttribute('height')) || getComputedStyle(img).aspectRatio !== 'auto',
        decorative: alt === '' || img.getAttribute('role') === 'presentation' || img.getAttribute('aria-hidden') === 'true',
        bytes: sizes.get(src) || null,
      };
    });

  const clipsX = (el: Element | null): boolean => {
    for (let a = el?.parentElement; a && a !== document.body; a = a.parentElement) {
      const o = getComputedStyle(a).overflowX;
      if (o === 'hidden' || o === 'auto' || o === 'scroll' || o === 'clip') return true;
    }
    return false;
  };
  const all = Array.from(document.body?.querySelectorAll('*') ?? []).slice(0, 6000);
  const overflowing: string[] = [];
  const clipped: string[] = [];
  for (const el of all) {
    if (!isVisible(el)) continue;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (st.position !== 'fixed' && r.right > vw + 2 && r.left < vw && r.width < vw * 3 && !clipsX(el)) {
      if (overflowing.length < 12) overflowing.push(`${label(el)} (${Math.round(r.right - vw)}px past edge)`);
    }
    const hidesOverflow = st.overflowX === 'hidden' || st.overflowY === 'hidden' || st.overflow === 'hidden';
    const ownText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 20);
    if (
      hidesOverflow &&
      ownText &&
      st.textOverflow !== 'ellipsis' &&
      st.webkitLineClamp === 'none' &&
      (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 4) &&
      clipped.length < 12
    ) {
      clipped.push(label(el));
    }
  }
  const small: string[] = [];
  for (const el of Array.from(document.querySelectorAll('a[href], button, [role="button"], input[type="checkbox"], input[type="radio"], input[type="submit"]'))) {
    if (!isVisible(el) || el.closest('p')) continue; // inline text links are exempt (WCAG 2.5.8)
    const r = el.getBoundingClientRect();
    if ((r.width < 24 || r.height < 24) && small.length < 40) small.push(`${label(el)} (${Math.round(r.width)}×${Math.round(r.height)})`);
  }

  const insp = w.__insp ?? { cls: 0, long: [], scrollStart: Number.MAX_SAFE_INTEGER };
  const scrollTasks = insp.long.filter((t) => t.start >= insp.scrollStart);
  const fcp = performance.getEntriesByName('first-contentful-paint')[0];
  return {
    title: document.title ?? '',
    metaDescription: (document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '').trim().slice(0, 400),
    headings: Array.from(document.querySelectorAll('h2, h3'))
      .map((h) => (h.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 120))
      .filter(Boolean)
      .slice(0, 25),
    mainText: (() => {
      const root = document.querySelector('main') ?? document.querySelector('article') ?? document.body;
      let text = (root as HTMLElement | null)?.innerText ?? '';
      if (root === document.body) {
        for (const el of Array.from(document.querySelectorAll('header, nav, footer, [role="navigation"], [role="banner"], [role="contentinfo"]'))) {
          const t = (el as HTMLElement).innerText;
          if (t && t.length > 3) text = text.replace(t, ' ');
        }
      }
      return text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim().slice(0, 20000);
    })(),
    h1: (document.querySelector('h1')?.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 200),
    images,
    layout: {
      viewportWidth: vw,
      documentWidth: document.documentElement.scrollWidth,
      overflowingElements: overflowing,
      smallTapTargets: small,
      clippedText: clipped,
    },
    speed: {
      cls: Math.round(insp.cls * 1000) / 1000,
      longTasksDuringScroll: scrollTasks.length,
      longestTaskMs: scrollTasks.reduce((m, t) => Math.max(m, t.duration), 0),
      domNodes: document.getElementsByTagName('*').length,
      firstContentfulPaintMs: fcp ? Math.round(fcp.startTime) : null,
    },
  };
}

/** Installed before any page script: measures layout shift and long tasks. */
const INIT_SCRIPT = `
  // Some bundlers (esbuild keepNames) wrap functions in __name(); make it a no-op in the page.
  window.__name = window.__name || function (f) { return f; };
  window.__insp = { cls: 0, long: [], scrollStart: Number.MAX_SAFE_INTEGER };
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (!e.hadRecentInput) window.__insp.cls += e.value; } })
      .observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (e.duration > 200) window.__insp.long.push({ start: e.startTime, duration: e.duration }); } })
      .observe({ type: 'longtask', buffered: true });
  } catch (e) {}
`;

function runImpeccable(cdpPort: number, target: string): Promise<unknown[] | null> {
  const require = createRequire(import.meta.url);
  let cli: string;
  try {
    cli = path.join(path.dirname(require.resolve('impeccable/package.json')), 'cli', 'bin', 'cli.js');
  } catch {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [cli, 'detect', '--json', '--no-config', '--cdp', String(cdpPort), '--target', target],
      {
        timeout: 60_000,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, IMPECCABLE_HOME: process.env.IMPECCABLE_HOME ?? '/tmp/impeccable' },
      },
      (err, stdout) => {
        // Exit code 2 means "findings", which is a successful scan.
        if (err && (err as { code?: number }).code !== 2) return resolve(null);
        try {
          const parsed = JSON.parse(stdout);
          resolve(Array.isArray(parsed) ? parsed : null);
        } catch {
          resolve(null);
        }
      }
    );
  });
}

/** Real visitor: one Chromium for the batch with a DevTools port for the Impeccable detector. */
export async function createChromiumVisitor(): Promise<PageVisitor> {
  const { chromium } = await import('playwright');
  const cdpPort = 9300 + Math.floor(Math.random() * 600);
  const browser = await chromium.launch({
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', `--remote-debugging-port=${cdpPort}`],
  });

  async function openPage(device: InspectorDevice) {
    const context = await browser.newContext({
      viewport: VIEWPORTS[device],
      deviceScaleFactor: 1,
      isMobile: device === 'mobile',
      hasTouch: device === 'mobile',
      userAgent:
        device === 'mobile'
          ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
          : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    });
    await context.route('**/*', (route) => {
      try {
        const u = new URL(route.request().url());
        if ((u.protocol === 'http:' || u.protocol === 'https:') && isBlockedHost(u.hostname)) return route.abort('blockedbyclient');
      } catch {
        /* data: and blob: URLs pass */
      }
      return route.continue();
    });
    await context.addInitScript(INIT_SCRIPT);
    return { context, page: await context.newPage() };
  }

  return {
    async visit(url, device) {
      const { context, page } = await openPage(device);
      try {
        const res = await page.goto(url, { waitUntil: 'load', timeout: 45_000 });
        if (!res || res.status() >= 400) throw new Error(`The page answered HTTP ${res?.status() ?? 'error'}`);
        await page.waitForTimeout(1500);
        // Scroll through the page like a visitor: loads lazy images and measures scroll lag.
        await page.evaluate(async () => {
          const w = window as unknown as { __insp?: { scrollStart: number } };
          if (w.__insp) w.__insp.scrollStart = performance.now();
          const step = Math.max(300, Math.round(window.innerHeight * 0.8));
          for (let i = 0; i < 15 && window.scrollY + window.innerHeight < document.documentElement.scrollHeight; i++) {
            window.scrollBy(0, step);
            await new Promise((r) => setTimeout(r, 150));
          }
          window.scrollTo(0, 0);
          await new Promise((r) => setTimeout(r, 400));
        });
        const facts = await page.evaluate(collectFactsInPage);
        const firstScreen = await page.screenshot({ type: 'jpeg', quality: 60, timeout: 15_000 }).catch(() => null);
        const impeccable = await runImpeccable(cdpPort, page.url());
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        const screenshot = await page
          .screenshot({
            type: 'jpeg',
            quality: 55,
            fullPage: true,
            ...(height > MAX_SCREENSHOT_HEIGHT ? { clip: { x: 0, y: 0, width: VIEWPORTS[device].width, height: MAX_SCREENSHOT_HEIGHT } } : {}),
            timeout: 30_000,
          })
          .catch(() => null);
        return { ...facts, finalUrl: page.url(), impeccable, screenshot, firstScreen };
      } finally {
        await context.close();
      }
    },
    async discoverLinks(url, limit) {
      const { context, page } = await openPage('desktop');
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        const hrefs = await page.evaluate(() => Array.from(document.querySelectorAll('a[href]')).map((a) => (a as HTMLAnchorElement).href));
        const host = new URL(page.url()).hostname.replace(/^www\./, '');
        const seen = new Set<string>();
        const out: string[] = [];
        for (const h of hrefs) {
          try {
            const u = new URL(h);
            if (u.hostname.replace(/^www\./, '') !== host || !/^https?:$/.test(u.protocol)) continue;
            if (/\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|mp4)$/i.test(u.pathname)) continue;
            u.hash = '';
            u.search = '';
            const key = u.toString().replace(/\/$/, '');
            if (seen.has(key) || u.pathname === '/' || /\/(cart|checkout|account|login|wp-admin|my-account)/i.test(u.pathname)) continue;
            seen.add(key);
            out.push(u.toString());
          } catch {
            /* skip */
          }
        }
        // Prefer shallow pages (main sections) over deep ones.
        return out.sort((a, b) => a.split('/').length - b.split('/').length).slice(0, limit);
      } catch {
        return [];
      } finally {
        await context.close();
      }
    },
    async close() {
      await browser.close();
    },
  };
}

/** Keeps the newest KEEP_BATCHES screenshot folders, plus any batch published to the client (spec 14). */
export async function pruneOldBatches(projectDir: string, keep: Set<string> = new Set()) {
  try {
    const entries = await readdir(projectDir);
    const withTime = await Promise.all(entries.map(async (e) => ({ e, t: (await stat(path.join(projectDir, e))).mtimeMs })));
    for (const { e } of withTime.sort((a, b) => b.t - a.t).slice(KEEP_BATCHES)) {
      if (keep.has(e)) continue;
      await rm(path.join(projectDir, e), { recursive: true, force: true });
    }
  } catch {
    /* nothing to prune */
  }
}

export async function processPageInspectJob(
  raw: unknown,
  deps: {
    db?: Database;
    visitor?: PageVisitor;
    storageDir?: string;
    grammar?: (text: string, language: string) => Promise<GrammarFact[]>;
    aiReviewer?: (input: PageAiReviewInput) => Promise<{ output: PageAiReview; modelId: string; estimatedCostMicroUsd: number }>;
  } = {}
): Promise<{ batchId: string; inspected: number; failed: number; aiReviewed: number }> {
  const job = PageInspectJobSchema.parse(raw);
  const db = deps.db ?? getAdminDb();
  const [project] = await db
    .select({
      id: projects.id,
      organizationId: projects.organizationId,
      domain: projects.normalizedDomain,
      language: projects.targetLanguage,
      country: projects.targetCountry,
    })
    .from(projects)
    .where(eq(projects.id, job.projectId));
  if (!project || project.organizationId !== job.organizationId) throw new Error('Project not found');

  const visitor = deps.visitor ?? (await createChromiumVisitor());
  const storageRoot = deps.storageDir ?? process.env.REPORTS_STORAGE_DIR ?? '/data/reports';
  const batchId = randomUUID();
  const relDir = path.posix.join('inspections', project.id, batchId);
  let inspected = 0;
  let failed = 0;
  let aiReviewed = 0;
  /** Once the budget or configuration stops the AI review, skip it for the rest of the batch. */
  let aiStop: string | null = null;
  const grammar =
    deps.grammar ??
    (languageToolUrl() || process.env.MOCK_SIDECARS === 'true' ? (t: string, l: string) => checkGrammar(t, l) : null);
  const aiReviewer =
    deps.aiReviewer ??
    ((input: PageAiReviewInput) =>
      runPageAiReview({
        organizationId: project.organizationId,
        projectId: project.id,
        input,
        ledgerWriter: createDbLedgerWriter(db),
        budgetChecker: createDbBudgetChecker(db),
      }));

  try {
    const urls = await pickLighthouseUrls(db, project.id, project.domain, job.maxPages);
    if (urls.length < job.maxPages && urls[0]) {
      for (const link of await visitor.discoverLinks(urls[0], job.maxPages * 2)) {
        const norm = (s: string) => s.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
        if (!urls.some((u) => norm(u) === norm(link))) urls.push(link);
        if (urls.length >= job.maxPages) break;
      }
    }

    await mkdir(path.join(storageRoot, relDir), { recursive: true });

    for (const [index, url] of urls.entries()) {
      try {
        const safe = await validateHttpTargetUrl(url);
        const issues: InspectorIssue[] = [];
        const shots: Partial<Record<InspectorDevice, string>> = {};
        const metrics: Record<string, unknown> = {};
        let title = '';
        let h1 = '';
        let finalUrl = safe;
        let metaDescription = '';
        let headings: string[] = [];
        let mainText = '';
        const imagesWithoutAlt = new Set<string>();
        const firstScreens: Array<{ device: InspectorDevice; jpeg: Uint8Array }> = [];
        for (const device of ['mobile', 'desktop'] as const) {
          const v = await visitor.visit(safe, device);
          title ||= v.title;
          h1 ||= v.h1;
          metaDescription ||= v.metaDescription;
          if (!headings.length) headings = v.headings;
          if (v.mainText.length > mainText.length) mainText = v.mainText;
          for (const img of v.images) if (!img.decorative && !(img.alt ?? '').trim()) imagesWithoutAlt.add(imageBaseName(img.src) || img.src.slice(0, 100));
          if (v.firstScreen) firstScreens.push({ device, jpeg: new Uint8Array(v.firstScreen) });
          finalUrl = v.finalUrl || finalUrl;
          issues.push(...analyzeImages(v.images, device), ...analyzeLayout(v.layout, device), ...analyzeSpeed(v.speed, device));
          if (v.impeccable) issues.push(...mapImpeccableFindings(v.impeccable, device));
          metrics[device] = {
            images: v.images.length,
            documentWidth: v.layout.documentWidth,
            viewportWidth: v.layout.viewportWidth,
            ...v.speed,
            designChecks: v.impeccable ? 'ok' : 'unavailable',
          };
          if (v.screenshot) {
            const file = path.posix.join(relDir, `${index}-${device}.jpg`);
            await writeFile(path.join(storageRoot, file), v.screenshot);
            shots[device] = file;
          }
        }
        issues.push(...analyzeSlug(finalUrl, title, h1));
        const isHomepage = (() => {
          try {
            return new URL(finalUrl).pathname.replace(/\/+$/, '') === '';
          } catch {
            return false;
          }
        })();
        issues.push(...analyzeWriting({ text: mainText, isHomepage }));
        if (grammar && mainText.length > 80) {
          const matches = await grammar(mainText.slice(0, 6000), languageVariant(project.language, project.country)).catch(() => null);
          if (matches) issues.push(...analyzeGrammar(matches));
          metrics.grammarChecks = matches ? 'ok' : 'unavailable';
        }
        const merged = mergeDeviceIssues(issues);
        const { score, categories } = scoreInspection(merged);
        metrics.title = title.slice(0, 200);
        metrics.h1 = h1;
        metrics.metaDescription = metaDescription;
        metrics.words = mainText ? mainText.split(/\s+/).length : 0;

        const reviewInput: PageAiReviewInput = {
          url: finalUrl,
          title,
          metaDescription,
          h1,
          headings,
          text: mainText,
          imagesWithoutAlt: [...imagesWithoutAlt].slice(0, 8),
          alreadyFound: merged.map((i) => i.title),
          screenshots: firstScreens,
        };
        const contentHash = createHash('sha256').update(pageReviewCacheKey(reviewInput)).digest('hex').slice(0, 40);
        let aiReviewJson: Record<string, unknown> | null = null;
        if (job.aiReview) {
          if (aiStop) {
            aiReviewJson = { status: 'skipped', reason: aiStop };
          } else {
            const [previous] = await db
              .select({ ai: pageInspections.aiReviewJson })
              .from(pageInspections)
              .where(
                and(
                  eq(pageInspections.projectId, project.id),
                  eq(pageInspections.contentHash, contentHash),
                  sql`${pageInspections.aiReviewJson}->>'status' = 'ok'`
                )
              )
              .orderBy(desc(pageInspections.inspectedAt))
              .limit(1);
            if (previous?.ai) {
              aiReviewJson = { ...(previous.ai as Record<string, unknown>), cached: true, costMicroUsd: 0 };
              aiReviewed += 1;
            } else {
              try {
                const r = await aiReviewer(reviewInput);
                aiReviewJson = { status: 'ok', model: r.modelId, costMicroUsd: r.estimatedCostMicroUsd, cached: false, review: r.output };
                aiReviewed += 1;
              } catch (err) {
                if (err instanceof AiBudgetExceededError) aiStop = 'The monthly budget for this client is used up.';
                else if (err instanceof AiConfigError) aiStop = 'AI is not set up on the server.';
                aiReviewJson = aiStop
                  ? { status: 'skipped', reason: aiStop }
                  : { status: 'error', reason: (err as Error).message.slice(0, 300) };
              }
            }
          }
        }
        await db.insert(pageInspections).values({
          organizationId: project.organizationId,
          projectId: project.id,
          batchId,
          url: finalUrl,
          status: 'ok',
          score,
          categoryScoresJson: categories,
          issuesJson: merged,
          metricsJson: metrics,
          screenshotMobile: shots.mobile ?? null,
          screenshotDesktop: shots.desktop ?? null,
          aiReviewJson,
          contentHash,
        });
        inspected += 1;
      } catch (err) {
        failed += 1;
        await db.insert(pageInspections).values({
          organizationId: project.organizationId,
          projectId: project.id,
          batchId,
          url,
          status: 'error',
          errorMessage: (err as Error).message.slice(0, 500),
        });
      }
    }
  } finally {
    await visitor.close();
    // Marks the batch finished so it can be published to the client (spec 14).
    await db
      .update(pageInspections)
      .set({ batchCompletedAt: new Date() })
      .where(eq(pageInspections.batchId, batchId))
      .catch(() => undefined);
    const published = await db
      .select({ batchId: clientPublications.pageCheckBatchId })
      .from(clientPublications)
      .where(eq(clientPublications.projectId, project.id))
      .orderBy(desc(clientPublications.publishedAt))
      .limit(5)
      .catch(() => null);
    // If publications cannot be read, keep everything rather than delete what a client may be viewing.
    if (published) {
      const keep = new Set(published.map((r) => r.batchId).filter((b): b is string => Boolean(b)));
      await pruneOldBatches(path.join(storageRoot, 'inspections', project.id), keep);
    }
  }
  return { batchId, inspected, failed, aiReviewed };
}
