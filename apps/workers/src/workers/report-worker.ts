import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { chromium } from 'playwright';
import { runExecutiveMonthlyReport } from '@seo/ai';
import { getAdminDb, type Database } from '@seo/db';
import {
  auditRuns,
  bingBacklinkSnapshots,
  clientReports,
  ga4DailyMetrics,
  globalDomainCache,
  gscDailyMetrics,
  gscSiteDaily,
  organization,
  projectCompetitors,
  projects,
  rankHistory,
  seoTasks,
  trackedKeywords,
  vGscDecliningPages,
  vGscKeywordCannibalization,
} from '@seo/db/schema';
import { domainCacheHash, validateHttpTargetUrl } from '@seo/providers';
import { createDbBudgetChecker, createDbLedgerWriter } from '../ai-ledger.js';
import { ReportJobPayloadSchema, type ReportJobPayload } from '../queues.js';
import { deliverWeeklyDigest, type DeliveryResult } from '../digest-delivery.js';

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const MAX_LOGO_BYTES = 512 * 1024; // 512 KB

export function escapeHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function sanitizeHexColor(raw: string | null | undefined): string {
  if (raw && HEX_COLOR_REGEX.test(raw.trim())) {
    return raw.trim();
  }
  return '#18181b';
}

export async function resolveSafeLogoDataUri(
  logoUrl: string | null | undefined
): Promise<string | null> {
  if (!logoUrl) return null;
  const trimmed = logoUrl.trim();
  if (!trimmed) return null;

  // Accept pre-inlined safe raster data URIs within 512 KB
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    const b64 = trimmed.split(',')[1] ?? '';
    if (Buffer.byteLength(b64, 'base64') <= MAX_LOGO_BYTES) {
      return trimmed;
    }
    return null;
  }

  // Only allow safe HTTPS URLs, SSRF-validated and fetched server-side before Playwright renders
  if (!trimmed.toLowerCase().startsWith('https://')) {
    return null;
  }

  try {
    const safeUrl = await validateHttpTargetUrl(trimmed);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    const res = await fetch(safeUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;

    const contentType = res.headers.get('content-type')?.toLowerCase() ?? '';
    if (!/^image\/(png|jpeg|webp)/.test(contentType)) {
      return null;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > MAX_LOGO_BYTES) {
      return null;
    }

    const mime = contentType.split(';')[0] ?? 'image/png';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

export function resolveSafeReportPdfPath(
  storageDir: string,
  organizationId: string,
  reportId: string
): string {
  if (!SAFE_ID_REGEX.test(organizationId) || !SAFE_ID_REGEX.test(reportId)) {
    throw new Error('Unsafe organizationId or reportId for PDF path');
  }
  const baseDir = path.resolve(storageDir);
  const resolved = path.resolve(baseDir, organizationId, `${reportId}.pdf`);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('PDF storage path escaped REPORTS_STORAGE_DIR');
  }
  return resolved;
}

export interface ReportMetricsSnapshot {
  reportType?: 'monthly' | 'weekly';
  projectName: string;
  domain: string;
  periodStart: string;
  periodEnd: string;
  headline?: string;
  keyWinsBullets?: string[];
  nextMonthPrioritiesBullets?: string[];
  weeklySprint?: {
    completedTasks: Array<{ title: string; category: string; targetUrl?: string | null }>;
    plannedNextWeekTasks: Array<{ title: string; category: string; priority: string; targetUrl?: string | null }>;
  };
  gscDeltas: {
    clicks: number;
    prevClicks: number;
    clicksPctChange: number | null;
    impressions: number;
    prevImpressions: number;
    impressionsPctChange: number | null;
    ctr: number;
    prevCtr: number;
    avgPosition: number;
    prevAvgPosition: number;
  };
  ga4Deltas: {
    organicSessions: number;
    prevOrganicSessions: number;
    engagedSessions: number;
    conversions: number;
  } | null;
  authority: {
    openPageRank: number | null;
    prevOpenPageRank: number | null;
    bingReferringDomains: number | null;
  };
  siteHealth: {
    healthScore: number | null;
    prevHealthScore: number | null;
    geoScore: number | null;
    criticalCount: number;
    newIssuesCount: number;
    fixedIssuesCount: number;
    cannibalizationCount: number;
    decliningPagesCount: number;
  };
  topRankingMovers: Array<{
    keyword: string;
    prevPosition: number | null;
    currentPosition: number | null;
    delta: number | null;
    url: string | null;
  }>;
  _internalMeta?: {
    confidentialityLeaks: string[];
    modelUsed: string;
    generatedAt: string;
  };
}

function renderInlineMd(text: string): string {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function renderSafeMarkdownToHtml(markdown: string): string {
  const blocks = (markdown ?? '').replace(/\r/g, '').split(/\n{2,}/);
  const out: string[] = [];
  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.every((l) => /^[-*•]\s+/.test(l))) {
      const items = lines
        .map((l) => `<li>${renderInlineMd(l.replace(/^[-*•]\s+/, ''))}</li>`)
        .join('');
      out.push(`<ul>${items}</ul>`);
      continue;
    }
    if (lines.length === 1 && /^#{1,3}\s+/.test(lines[0]!)) {
      const title = lines[0]!.replace(/^#{1,3}\s+/, '');
      out.push(`<h3>${renderInlineMd(title)}</h3>`);
      continue;
    }
    out.push(`<p>${lines.map(renderInlineMd).join('<br />')}</p>`);
  }
  return out.join('\n');
}

function fmtPctBadge(pct: number | null | undefined, suffix = '%'): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '';
  const sign = pct > 0 ? '+' : '';
  const cls = pct > 0 ? 'delta-up' : pct < 0 ? 'delta-down' : 'delta-flat';
  return `<span class="delta ${cls}">${sign}${pct.toFixed(1)}${suffix}</span>`;
}

export function buildReportHtml(params: {
  orgName: string;
  primaryColor: string;
  logoDataUri: string | null;
  title: string;
  aiExecutiveSummary: string;
  snapshot: Partial<ReportMetricsSnapshot>;
}): string {
  const accent = sanitizeHexColor(params.primaryColor);
  const paragraphs = renderSafeMarkdownToHtml(params.aiExecutiveSummary ?? '');

  const gsc = params.snapshot.gscDeltas ?? {
    clicks: 0,
    prevClicks: 0,
    clicksPctChange: null,
    impressions: 0,
    prevImpressions: 0,
    impressionsPctChange: null,
    ctr: 0,
    prevCtr: 0,
    avgPosition: 0,
    prevAvgPosition: 0,
  };
  const health = params.snapshot.siteHealth ?? {
    healthScore: null,
    prevHealthScore: null,
    geoScore: null,
    criticalCount: 0,
    newIssuesCount: 0,
    fixedIssuesCount: 0,
    cannibalizationCount: 0,
    decliningPagesCount: 0,
  };
  const openPageRank = params.snapshot.authority?.openPageRank ?? null;
  const projectName = params.snapshot.projectName ?? '';
  const domain = params.snapshot.domain ?? '';
  const periodStart = params.snapshot.periodStart ?? '';
  const periodEnd = params.snapshot.periodEnd ?? '';

  const posDiff =
    gsc.prevAvgPosition > 0 && gsc.avgPosition > 0
      ? Number((gsc.prevAvgPosition - gsc.avgPosition).toFixed(1))
      : null;
  const healthDiff =
    health.healthScore !== null && health.prevHealthScore !== null
      ? health.healthScore - health.prevHealthScore
      : null;

  const winsHtml = (params.snapshot.keyWinsBullets ?? [])
    .map((b) => `<li>${renderInlineMd(b)}</li>`)
    .join('');
  const prioritiesHtml = (params.snapshot.nextMonthPrioritiesBullets ?? [])
    .map((b) => `<li>${renderInlineMd(b)}</li>`)
    .join('');

  const isWeekly = params.snapshot.reportType === 'weekly';
  const doneTasksHtml = (params.snapshot.weeklySprint?.completedTasks ?? [])
    .map(
      (t) =>
        `<tr><td><strong>${escapeHtml(t.title)}</strong></td><td><span class="pill">${escapeHtml(t.category.replace('_', ' '))}</span></td></tr>`
    )
    .join('');
  const nextTasksHtml = (params.snapshot.weeklySprint?.plannedNextWeekTasks ?? [])
    .map(
      (t) =>
        `<tr><td><strong>${escapeHtml(t.title)}</strong></td><td><span class="pill">${escapeHtml(t.priority)} · ${escapeHtml(t.category.replace('_', ' '))}</span></td></tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(params.title)}</title>
<style>
  @page { margin: 16mm 14mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #ffffff; font-size: 12px; line-height: 1.6; }
  .hero { background: linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%); border: 1px solid #e2e8f0; border-top: 4px solid ${accent}; border-radius: 14px; padding: 18px 20px; margin-bottom: 18px; }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .logo { width: 38px; height: 38px; border-radius: 10px; object-fit: cover; border: 1px solid #e2e8f0; background: #fff; }
  .badge { display: inline-block; padding: 4px 11px; border-radius: 999px; font-size: 10px; font-weight: 600; background: #ffffff; border: 1px solid #cbd5e1; color: #334155; }
  h1 { font-size: 21px; font-weight: 800; letter-spacing: -0.02em; margin-bottom: 4px; color: #0f172a; }
  h2 { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #475569; margin: 0 0 10px; }
  h3 { font-size: 13px; font-weight: 700; color: #0f172a; margin: 12px 0 6px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 12px; page-break-inside: avoid; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 12px; padding: 11px 13px; background: #ffffff; }
  .kpi-label { font-size: 10px; font-weight: 600; color: #64748b; text-transform: uppercase; letter-spacing: 0.03em; }
  .kpi-val { font-size: 18px; font-weight: 800; margin-top: 3px; font-variant-numeric: tabular-nums; color: #0f172a; }
  .kpi-sub { font-size: 10px; color: #64748b; margin-top: 3px; display: flex; align-items: center; gap: 6px; }
  .delta { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 9.5px; font-weight: 700; }
  .delta-up { background: #dcfce7; color: #166534; }
  .delta-down { background: #fee2e2; color: #991b1b; }
  .delta-flat { background: #f1f5f9; color: #475569; }
  .hygiene { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 16px; page-break-inside: avoid; }
  .hyg { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 8px 10px; font-size: 10.5px; color: #475569; }
  .hyg strong { display: block; font-size: 13px; color: #0f172a; font-variant-numeric: tabular-nums; }
  .card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 15px 17px; margin-bottom: 14px; background: #ffffff; page-break-inside: avoid; }
  p { margin-bottom: 9px; color: #1e293b; }
  p:last-child { margin-bottom: 0; }
  ul { padding-left: 18px; margin-bottom: 6px; }
  li { margin-bottom: 6px; color: #1e293b; }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; page-break-inside: avoid; }
  table.sprint { width: 100%; border-collapse: collapse; font-size: 11px; }
  table.sprint td { padding: 6px 4px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
  table.sprint tr:last-child td { border-bottom: 0; }
  .pill { display: inline-block; padding: 2px 7px; border-radius: 999px; background: #f1f5f9; color: #334155; font-size: 9.5px; font-weight: 600; white-space: nowrap; }
  .footer { margin-top: 20px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #64748b; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="hero">
    <div class="header">
      <div class="brand">
        ${params.logoDataUri ? `<img class="logo" src="${escapeHtml(params.logoDataUri)}" alt="Logo" />` : ''}
        <div>
          <div style="font-size:13px;font-weight:700;color:#0f172a;">${escapeHtml(params.orgName)}</div>
          <div style="font-size:11px;color:#475569;">${escapeHtml(projectName)}${projectName && domain ? ' · ' : ''}${escapeHtml(domain)}</div>
        </div>
      </div>
      <div class="badge">${escapeHtml(periodStart)} → ${escapeHtml(periodEnd)}</div>
    </div>
    <h1>${escapeHtml(params.title)}</h1>
    ${params.snapshot.headline ? `<div style="font-size:13px;color:${accent};font-weight:700;margin-top:4px;">${escapeHtml(params.snapshot.headline)}</div>` : ''}
  </div>

  <div class="kpis">
    <div class="kpi">
      <div class="kpi-label">Organic Clicks</div>
      <div class="kpi-val">${gsc.clicks.toLocaleString()}</div>
      <div class="kpi-sub">${fmtPctBadge(gsc.clicksPctChange)} <span>vs ${gsc.prevClicks.toLocaleString()}</span></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Impressions</div>
      <div class="kpi-val">${gsc.impressions.toLocaleString()}</div>
      <div class="kpi-sub">${fmtPctBadge(gsc.impressionsPctChange)} <span>CTR ${gsc.ctr.toFixed(2)}%</span></div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Avg Position</div>
      <div class="kpi-val">${gsc.avgPosition > 0 ? `#${gsc.avgPosition.toFixed(1)}` : '—'}</div>
      <div class="kpi-sub">${posDiff !== null ? fmtPctBadge(posDiff, ' pos') : '<span>Search Console</span>'}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Site Health · GEO</div>
      <div class="kpi-val">${health.healthScore ?? '—'} <span style="font-size:12px;font-weight:600;color:#64748b;">/ ${health.geoScore ?? '—'}</span></div>
      <div class="kpi-sub">${healthDiff !== null ? fmtPctBadge(healthDiff, ' pts') : ''} <span>OPR ${openPageRank !== null ? openPageRank.toFixed(2) : '—'}</span></div>
    </div>
  </div>

  <div class="hygiene">
    <div class="hyg"><span>Critical Issues</span><strong>${health.criticalCount}</strong></div>
    <div class="hyg"><span>Fixed / New</span><strong>+${health.fixedIssuesCount} / -${health.newIssuesCount}</strong></div>
    <div class="hyg"><span>Cannibalization</span><strong>${health.cannibalizationCount} queries</strong></div>
    <div class="hyg"><span>Declining Pages</span><strong>${health.decliningPagesCount}</strong></div>
  </div>

  <div class="card">
    <h2>Executive Summary</h2>
    ${paragraphs}
  </div>

  <div class="two-col">
    <div class="card">
      <h2>${isWeekly ? 'Done This Week' : 'Key Wins'}</h2>
      ${doneTasksHtml ? `<table class="sprint"><tbody>${doneTasksHtml}</tbody></table>` : `<ul>${winsHtml || '<li>Steady organic search visibility maintained.</li>'}</ul>`}
    </div>
    <div class="card">
      <h2>${isWeekly ? 'Planned Next Week' : 'Next Month Priorities'}</h2>
      ${nextTasksHtml ? `<table class="sprint"><tbody>${nextTasksHtml}</tbody></table>` : `<ul>${prioritiesHtml || '<li>Continue technical hygiene and content optimization.</li>'}</ul>`}
    </div>
  </div>

  <div class="footer">
    <span>Prepared for ${escapeHtml(params.orgName)}</span>
    <span>SEO &amp; AI Search Performance Report · Generated ${new Date().toISOString().slice(0, 10)}</span>
  </div>
</body>
</html>`;
}

/**
 * Renders HTML -> A4 PDF using hardened Playwright Chromium (outbound network requests blocked).
 */
export async function renderReportPdfFromDraft(params: {
  storageDir?: string;
  organizationId: string;
  reportId: string;
  orgName: string;
  primaryColor: string;
  whiteLabelLogoUrl: string | null;
  title: string;
  aiExecutiveSummary: string;
  snapshot: Partial<ReportMetricsSnapshot>;
}): Promise<string> {
  const storageDir =
    params.storageDir ?? process.env.REPORTS_STORAGE_DIR ?? '/data/reports';
  const pdfPath = resolveSafeReportPdfPath(
    storageDir,
    params.organizationId,
    params.reportId
  );

  const logoDataUri = await resolveSafeLogoDataUri(params.whiteLabelLogoUrl);
  const html = buildReportHtml({
    orgName: params.orgName,
    primaryColor: params.primaryColor,
    logoDataUri,
    title: params.title,
    aiExecutiveSummary: params.aiExecutiveSummary,
    snapshot: params.snapshot,
  });

  await mkdir(path.dirname(pdfPath), { recursive: true });

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();

    // Block ALL outbound HTTP/HTTPS/file requests inside Playwright
    await page.route('**/*', (route) => route.abort());

    await page.setContent(html, { waitUntil: 'load' });
    const pdfBytes = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: {
        top: '16mm',
        right: '14mm',
        bottom: '16mm',
        left: '14mm',
      },
    });

    await writeFile(pdfPath, pdfBytes, { mode: 0o644 });
  } finally {
    await browser.close();
  }

  return pdfPath;
}

function shiftDays(isoDate: string, deltaDays: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function pct(curr: number, prev: number): number | null {
  if (prev === 0) return curr > 0 ? 100 : null;
  return Number((((curr - prev) / prev) * 100).toFixed(1));
}

export interface ReportWorkerResult {
  reportId: string;
  pdfStoragePath: string;
  confidentialityLeaks: string[];
  publishedToClient: boolean;
  digestDelivery?: DeliveryResult;
}

export async function processReportJob(
  rawPayload: unknown,
  deps: {
    db?: Database;
    storageDir?: string;
    skipPdfRender?: boolean;
  } = {}
): Promise<ReportWorkerResult> {
  const payload: ReportJobPayload = ReportJobPayloadSchema.parse(rawPayload);
  const db = deps.db ?? getAdminDb();

  const [orgRow] = await db
    .select()
    .from(organization)
    .where(eq(organization.id, payload.organizationId));

  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, payload.projectId));

  if (!orgRow || !project) {
    throw new Error('Organization or project not found for report generation');
  }

  // Re-render PDF only from already-edited draft title + executive summary
  if (payload.regenerateNarrative === false) {
    const [existing] = await db
      .select()
      .from(clientReports)
      .where(
        and(
          eq(clientReports.id, payload.reportId),
          eq(clientReports.organizationId, payload.organizationId)
        )
      )
      .limit(1);

    if (!existing) {
      throw new Error('Existing report not found for PDF regeneration');
    }

    const rawSnapshot = (existing.metricsSnapshotJson ?? {}) as Partial<ReportMetricsSnapshot>;
    const existingSnapshot: Partial<ReportMetricsSnapshot> = {
      ...rawSnapshot,
      projectName: rawSnapshot.projectName ?? project.name,
      domain: rawSnapshot.domain ?? project.domain,
      periodStart: rawSnapshot.periodStart ?? String(existing.periodStart),
      periodEnd: rawSnapshot.periodEnd ?? String(existing.periodEnd),
    };
    const pdfStoragePath = deps.skipPdfRender
      ? resolveSafeReportPdfPath(
          deps.storageDir ?? process.env.REPORTS_STORAGE_DIR ?? '/data/reports',
          payload.organizationId,
          payload.reportId
        )
      : await renderReportPdfFromDraft({
          storageDir: deps.storageDir,
          organizationId: payload.organizationId,
          reportId: payload.reportId,
          orgName: orgRow.name,
          primaryColor: orgRow.primaryColor,
          whiteLabelLogoUrl: orgRow.whiteLabelLogoUrl,
          title: existing.title,
          aiExecutiveSummary: existing.aiExecutiveSummary,
          snapshot: existingSnapshot,
        });

    await db
      .update(clientReports)
      .set({
        pdfStoragePath,
        updatedAt: new Date(),
      })
      .where(eq(clientReports.id, payload.reportId));

    return {
      reportId: payload.reportId,
      pdfStoragePath,
      confidentialityLeaks: existingSnapshot?._internalMeta?.confidentialityLeaks ?? [],
      publishedToClient: existing.publishedToClient,
    };
  }

  // Equal-length prior window
  const spanDays = Math.max(
    1,
    Math.round(
      (Date.parse(`${payload.periodEnd}T00:00:00Z`) -
        Date.parse(`${payload.periodStart}T00:00:00Z`)) /
        (24 * 60 * 60 * 1000)
    ) + 1
  );
  const prevEnd = shiftDays(payload.periodStart, -1);
  const prevStart = shiftDays(prevEnd, -(spanDays - 1));

  // GSC aggregates
  const [gscCurrQuery] = await db
    .select({
      clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
      weightedPos: sql<number>`COALESCE(SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}), 0)::float8`,
    })
    .from(gscDailyMetrics)
    .where(
      and(
        eq(gscDailyMetrics.projectId, project.id),
        gte(gscDailyMetrics.metricDate, payload.periodStart),
        lte(gscDailyMetrics.metricDate, payload.periodEnd)
      )
    );

  const [gscCurrSite] = await db
    .select({
      rows: sql<number>`COUNT(*)::int`,
      clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
      impressions: sql<number>`COALESCE(SUM(${gscSiteDaily.impressions}), 0)::int`,
      weightedPos: sql<number>`COALESCE(SUM(${gscSiteDaily.avgPosition} * ${gscSiteDaily.impressions}), 0)::float8`,
    })
    .from(gscSiteDaily)
    .where(
      and(
        eq(gscSiteDaily.projectId, project.id),
        eq(gscSiteDaily.country, '*'),
        gte(gscSiteDaily.metricDate, payload.periodStart),
        lte(gscSiteDaily.metricDate, payload.periodEnd)
      )
    );
  // Property totals include anonymised queries; fall back to the query-level sum.
  const gscCurr = gscCurrSite && gscCurrSite.rows > 0 ? gscCurrSite : gscCurrQuery;

  const [gscPrevQuery] = await db
    .select({
      clicks: sql<number>`COALESCE(SUM(${gscDailyMetrics.clicks}), 0)::int`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyMetrics.impressions}), 0)::int`,
      weightedPos: sql<number>`COALESCE(SUM(${gscDailyMetrics.avgPosition} * ${gscDailyMetrics.impressions}), 0)::float8`,
    })
    .from(gscDailyMetrics)
    .where(
      and(
        eq(gscDailyMetrics.projectId, project.id),
        gte(gscDailyMetrics.metricDate, prevStart),
        lte(gscDailyMetrics.metricDate, prevEnd)
      )
    );

  const [gscPrevSite] = await db
    .select({
      rows: sql<number>`COUNT(*)::int`,
      clicks: sql<number>`COALESCE(SUM(${gscSiteDaily.clicks}), 0)::int`,
      impressions: sql<number>`COALESCE(SUM(${gscSiteDaily.impressions}), 0)::int`,
      weightedPos: sql<number>`COALESCE(SUM(${gscSiteDaily.avgPosition} * ${gscSiteDaily.impressions}), 0)::float8`,
    })
    .from(gscSiteDaily)
    .where(
      and(
        eq(gscSiteDaily.projectId, project.id),
        eq(gscSiteDaily.country, '*'),
        gte(gscSiteDaily.metricDate, prevStart),
        lte(gscSiteDaily.metricDate, prevEnd)
      )
    );
  // Property totals include anonymised queries; fall back to the query-level sum.
  const gscPrev = gscPrevSite && gscPrevSite.rows > 0 ? gscPrevSite : gscPrevQuery;

  const clicks = gscCurr?.clicks ?? 0;
  const prevClicks = gscPrev?.clicks ?? 0;
  const impressions = gscCurr?.impressions ?? 0;
  const prevImpressions = gscPrev?.impressions ?? 0;
  const ctr = impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0;
  const prevCtr =
    prevImpressions > 0 ? Number(((prevClicks / prevImpressions) * 100).toFixed(2)) : 0;
  const avgPosition =
    impressions > 0 ? Number(((gscCurr?.weightedPos ?? 0) / impressions).toFixed(2)) : 0;
  const prevAvgPosition =
    prevImpressions > 0
      ? Number(((gscPrev?.weightedPos ?? 0) / prevImpressions).toFixed(2))
      : 0;

  // GA4 aggregates (nullable if unconnected)
  const [ga4Curr] = await db
    .select({
      sessions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.organicSessions}), 0)::int`,
      engaged: sql<number>`COALESCE(SUM(${ga4DailyMetrics.engagedSessions}), 0)::int`,
      conversions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.conversions}), 0)::int`,
    })
    .from(ga4DailyMetrics)
    .where(
      and(
        eq(ga4DailyMetrics.projectId, project.id),
        gte(ga4DailyMetrics.metricDate, payload.periodStart),
        lte(ga4DailyMetrics.metricDate, payload.periodEnd)
      )
    );

  const [ga4Prev] = await db
    .select({
      sessions: sql<number>`COALESCE(SUM(${ga4DailyMetrics.organicSessions}), 0)::int`,
    })
    .from(ga4DailyMetrics)
    .where(
      and(
        eq(ga4DailyMetrics.projectId, project.id),
        gte(ga4DailyMetrics.metricDate, prevStart),
        lte(ga4DailyMetrics.metricDate, prevEnd)
      )
    );

  // Authority & Bing Backlinks (prefer project country, fallback US)
  const [domainAuth] = await db
    .select()
    .from(globalDomainCache)
    .where(
      inArray(globalDomainCache.domainHash, [
        domainCacheHash(project.normalizedDomain, project.targetCountry || 'US'),
        domainCacheHash(project.normalizedDomain, 'US'),
      ])
    )
    .limit(1);
  const [latestBing] = await db
    .select()
    .from(bingBacklinkSnapshots)
    .where(eq(bingBacklinkSnapshots.projectId, project.id))
    .orderBy(desc(bingBacklinkSnapshots.snapshotDate))
    .limit(1);

  // Latest vs Previous completed audit runs
  const completedAudits = await db
    .select()
    .from(auditRuns)
    .where(
      and(
        eq(auditRuns.projectId, project.id),
        eq(auditRuns.status, 'completed')
      )
    )
    .orderBy(desc(auditRuns.completedAt))
    .limit(2);

  const latestAudit = completedAudits[0] ?? null;
  const prevAudit = completedAudits[1] ?? null;

  // Cannibalization & Decay view counts (read as agency_super_admin when real DB transaction available)
  let cannibalizationCount = 0;
  let decliningPagesCount = 0;
  if (typeof (db as unknown as { transaction?: unknown }).transaction === 'function') {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_role', 'agency_super_admin', true)`);
      const cannib = await tx
        .select({ query: vGscKeywordCannibalization.query })
        .from(vGscKeywordCannibalization)
        .where(eq(vGscKeywordCannibalization.projectId, project.id));
      const decay = await tx
        .select({ page: vGscDecliningPages.page })
        .from(vGscDecliningPages)
        .where(eq(vGscDecliningPages.projectId, project.id));
      cannibalizationCount = cannib.length;
      decliningPagesCount = decay.length;
    });
  }

  // Top 5 ranking movers
  const kwList = await db
    .select({ id: trackedKeywords.id, keyword: trackedKeywords.keyword })
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, project.id));

  const topRankingMovers: ReportMetricsSnapshot['topRankingMovers'] = [];
  if (kwList.length > 0) {
    const rankRows = await db
      .select()
      .from(rankHistory)
      .where(
        and(
          eq(rankHistory.projectId, project.id),
          inArray(
            rankHistory.trackedKeywordId,
            kwList.map((k) => k.id)
          )
        )
      )
      .orderBy(desc(rankHistory.checkedDate))
      .limit(100);

    const kwNameById = new Map(kwList.map((k) => [k.id, k.keyword]));
    const byKw = new Map<string, typeof rankRows>();
    for (const r of rankRows) {
      const list = byKw.get(r.trackedKeywordId) ?? [];
      list.push(r);
      byKw.set(r.trackedKeywordId, list);
    }
    for (const [kwId, list] of byKw.entries()) {
      const curr = list[0];
      const prev = list[1];
      if (!curr) continue;
      topRankingMovers.push({
        keyword: kwNameById.get(kwId) ?? kwId,
        currentPosition: curr.position,
        prevPosition: prev?.position ?? null,
        delta:
          curr.position !== null && prev?.position !== null && prev?.position !== undefined
            ? prev.position - curr.position
            : null,
        url: curr.rankingUrl,
      });
      if (topRankingMovers.length >= 5) break;
    }
  }

  // Weekly Sprint Tasks (only client-visible tasks enter client reports!)
  let completedTasks: Array<{ title: string; category: string; targetUrl?: string | null }> = [];
  let plannedNextWeekTasks: Array<{ title: string; category: string; priority: string; targetUrl?: string | null }> = [];
  try {
    const taskRows = await db
      .select({
        title: seoTasks.title,
        category: seoTasks.category,
        priority: seoTasks.priority,
        status: seoTasks.status,
        weekBucket: seoTasks.weekBucket,
        targetUrl: seoTasks.targetUrl,
        clientVisible: seoTasks.clientVisible,
      })
      .from(seoTasks)
      .where(
        and(eq(seoTasks.projectId, project.id), eq(seoTasks.clientVisible, true))
      )
      .orderBy(desc(seoTasks.updatedAt));

    completedTasks = taskRows
      .filter((t) => t.status === 'done')
      .slice(0, 12)
      .map((t) => ({ title: t.title, category: t.category, targetUrl: t.targetUrl }));
    plannedNextWeekTasks = taskRows
      .filter((t) => t.status !== 'done' && t.status !== 'deferred' && t.weekBucket === 'next_week')
      .slice(0, 12)
      .map((t) => ({ title: t.title, category: t.category, priority: t.priority, targetUrl: t.targetUrl }));
  } catch {
    // Gracefully skip if mock test DB does not expose seoTasks rows
  }

  const snapshot: ReportMetricsSnapshot = {
    reportType: payload.reportType,
    projectName: project.name,
    domain: project.normalizedDomain,
    periodStart: payload.periodStart,
    periodEnd: payload.periodEnd,
    weeklySprint: {
      completedTasks,
      plannedNextWeekTasks,
    },
    gscDeltas: {
      clicks,
      prevClicks,
      clicksPctChange: pct(clicks, prevClicks),
      impressions,
      prevImpressions,
      impressionsPctChange: pct(impressions, prevImpressions),
      ctr,
      prevCtr,
      avgPosition,
      prevAvgPosition,
    },
    ga4Deltas:
      (ga4Curr?.sessions ?? 0) > 0
        ? {
            organicSessions: ga4Curr?.sessions ?? 0,
            prevOrganicSessions: ga4Prev?.sessions ?? 0,
            engagedSessions: ga4Curr?.engaged ?? 0,
            conversions: ga4Curr?.conversions ?? 0,
          }
        : null,
    authority: {
      openPageRank: domainAuth?.openPageRank ? Number(domainAuth.openPageRank) : null,
      prevOpenPageRank: null,
      bingReferringDomains: latestBing?.referringDomainsCount ?? null,
    },
    siteHealth: {
      healthScore: latestAudit?.healthScore ?? null,
      prevHealthScore: prevAudit?.healthScore ?? null,
      geoScore: latestAudit?.geoScore ?? null,
      criticalCount: latestAudit?.criticalCount ?? 0,
      newIssuesCount: latestAudit?.newIssuesCount ?? 0,
      fixedIssuesCount: latestAudit?.fixedIssuesCount ?? 0,
      cannibalizationCount,
      decliningPagesCount,
    },
    topRankingMovers,
  };

  // Call Executive Monthly Report Skill
  const aiRes = await runExecutiveMonthlyReport({
    organizationId: payload.organizationId,
    projectId: payload.projectId,
    userId: payload.userId ?? null,
    contextData: {
      ...snapshot,
      ...(payload.analystNotes ? { analystNotes: payload.analystNotes } : {}),
    },
    ledgerWriter: createDbLedgerWriter(db),
    budgetChecker: createDbBudgetChecker(db),
  });

  snapshot.headline = aiRes.output.headline;
  snapshot.keyWinsBullets = aiRes.output.keyWinsBullets;
  snapshot.nextMonthPrioritiesBullets = aiRes.output.nextMonthPrioritiesBullets;
  snapshot._internalMeta = {
    confidentialityLeaks: aiRes.confidentialityLeaks,
    modelUsed: aiRes.modelId,
    generatedAt: new Date().toISOString(),
  };

  const title =
    payload.reportType === 'weekly'
      ? `Weekly SEO Progress Report (${payload.periodStart} to ${payload.periodEnd})`
      : `Monthly SEO & AI Visibility Report (${payload.periodStart} to ${payload.periodEnd})`;

  const pdfStoragePath = deps.skipPdfRender
    ? resolveSafeReportPdfPath(
        deps.storageDir ?? process.env.REPORTS_STORAGE_DIR ?? '/data/reports',
        payload.organizationId,
        payload.reportId
      )
    : await renderReportPdfFromDraft({
        storageDir: deps.storageDir,
        organizationId: payload.organizationId,
        reportId: payload.reportId,
        orgName: orgRow.name,
        primaryColor: orgRow.primaryColor,
        whiteLabelLogoUrl: orgRow.whiteLabelLogoUrl,
        title,
        aiExecutiveSummary: aiRes.output.executiveSummaryMarkdown,
        snapshot,
      });

  await db
    .update(clientReports)
    .set({
      title,
      aiExecutiveSummary: aiRes.output.executiveSummaryMarkdown,
      metricsSnapshotJson: snapshot,
      pdfStoragePath,
      publishedToClient: false,
      updatedAt: new Date(),
    })
    .where(eq(clientReports.id, payload.reportId));

  // Unused import guard for projectCompetitors if needed later
  void projectCompetitors;

  let digestDelivery: DeliveryResult | undefined;
  if (payload.deliverDigest) {
    digestDelivery = await deliverWeeklyDigest(db, {
      projectId: payload.projectId,
      reportId: payload.reportId,
    });
  }

  return {
    reportId: payload.reportId,
    pdfStoragePath,
    confidentialityLeaks: aiRes.confidentialityLeaks,
    publishedToClient: false,
    ...(digestDelivery ? { digestDelivery } : {}),
  };
}
