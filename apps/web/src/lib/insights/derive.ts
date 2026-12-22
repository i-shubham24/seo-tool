/**
 * Insight derivation — pure functions that turn stored results into short,
 * actionable "what changed" items. No I/O here, so every rule is unit-tested.
 *
 * Audience rules: `audience: 'agency'` items are never sent to client roles.
 */

export type InsightSeverity = 'critical' | 'warning' | 'positive' | 'info';
export type InsightAudience = 'agency' | 'all';

export type InsightKind =
  | 'traffic_anomaly'
  | 'declining_pages'
  | 'audit_score'
  | 'audit_failed'
  | 'sitemap_broken'
  | 'sitemap_removed'
  | 'seo_drift'
  | 'ai_citation_lost'
  | 'ai_citation_gained'
  | 'competitor_change'
  | 'snippet_competitor'
  | 'approval_changes_requested'
  | 'approval_ready'
  | 'approval_awaiting'
  | 'decay_tasks'
  | 'cms_published'
  | 'cms_failed'
  | 'report_published'
  | 'monitoring_gaps';

export interface Insight {
  id: string;
  kind: InsightKind;
  severity: InsightSeverity;
  audience: InsightAudience;
  title: string;
  detail?: string;
  /** Section slug relative to the project ('' = overview), plus optional query. */
  section: string;
  occurredAt: string;
  projectId?: string;
  projectName?: string;
}

const SEVERITY_RANK: Record<InsightSeverity, number> = { critical: 0, warning: 1, positive: 2, info: 3 };

export function sortInsights(items: Insight[]): Insight[] {
  return [...items].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
  );
}

export function filterForAudience(items: Insight[], isAgency: boolean): Insight[] {
  return isAgency ? items : items.filter((i) => i.audience === 'all');
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return url;
  }
}

const iso = (d: Date | string | null | undefined, fallback: Date) =>
  (d ? new Date(d) : fallback).toISOString();

// ---------------------------------------------------------------------------

export interface AnomalyInput {
  clicksZScore: number;
  recentAvgClicks: number;
  baselineAvgClicks: number;
  baselineDays: number;
  recentDays: number;
}

export function deriveTrafficAnomaly(a: AnomalyInput | null, now: Date): Insight[] {
  if (!a || a.baselineDays < 7 || a.recentDays < 3) return [];
  const pct =
    a.baselineAvgClicks > 0
      ? Math.round(((a.recentAvgClicks - a.baselineAvgClicks) / a.baselineAvgClicks) * 100)
      : 0;
  if (a.clicksZScore <= -1.5) {
    return [
      {
        id: 'traffic-drop',
        kind: 'traffic_anomaly',
        severity: a.clicksZScore <= -2.5 ? 'critical' : 'warning',
        audience: 'all',
        title: `Search clicks are down ${Math.abs(pct)}% this week`,
        detail: `${a.recentAvgClicks.toFixed(0)}/day vs a usual ${a.baselineAvgClicks.toFixed(0)}/day. This is outside normal weekly variation.`,
        section: '',
        occurredAt: now.toISOString(),
      },
    ];
  }
  if (a.clicksZScore >= 1.5) {
    return [
      {
        id: 'traffic-spike',
        kind: 'traffic_anomaly',
        severity: 'positive',
        audience: 'all',
        title: `Search clicks are up ${pct}% this week`,
        detail: `${a.recentAvgClicks.toFixed(0)}/day vs a usual ${a.baselineAvgClicks.toFixed(0)}/day.`,
        section: '',
        occurredAt: now.toISOString(),
      },
    ];
  }
  return [];
}

export interface DecliningPageInput {
  page: string;
  recentClicks: number;
  prevClicks: number;
  clickChangePct: number | null;
}

export function deriveDecliningPages(rows: DecliningPageInput[], now: Date): Insight[] {
  const real = rows.filter((r) => r.prevClicks >= 20 && (r.clickChangePct ?? 0) <= -20);
  if (real.length === 0) return [];
  const worst = [...real].sort((a, b) => (a.clickChangePct ?? 0) - (b.clickChangePct ?? 0))[0]!;
  return [
    {
      id: 'declining-pages',
      kind: 'declining_pages',
      severity: 'warning',
      audience: 'all',
      title: `${plural(real.length, 'page')} lost more than 20% of clicks`,
      detail: `Biggest drop: ${pathOf(worst.page)} (${worst.prevClicks} → ${worst.recentClicks} clicks).`,
      section: 'action-plan',
      occurredAt: now.toISOString(),
    },
  ];
}

export interface AuditRunInput {
  status: string;
  healthScore: number | null;
  criticalCount: number;
  newIssuesCount: number;
  fixedIssuesCount: number;
  /** Distinct audit rules still failing (what the fix list shows). */
  distinctProblems?: number;
  distinctCritical?: number;
  completedAt: Date | string | null;
  createdAt: Date | string;
  errorMessage?: string | null;
}

/** `runs` newest first. */
export function deriveAudit(runs: AuditRunInput[], now: Date): Insight[] {
  const out: Insight[] = [];
  const latest = runs[0];
  if (!latest) return out;
  if (latest.status === 'failed') {
    out.push({
      id: 'audit-failed',
      kind: 'audit_failed',
      severity: 'warning',
      audience: 'agency',
      title: 'The latest site audit failed',
      detail: latest.errorMessage ?? 'Re-run the audit from Site Health.',
      section: 'health',
      occurredAt: iso(latest.createdAt, now),
    });
  }
  const completed = runs.filter((r) => r.status === 'completed' && r.healthScore !== null);
  const cur = completed[0];
  if (!cur) return out;
  const prev = completed[1];
  const delta = prev && prev.healthScore !== null ? cur.healthScore! - prev.healthScore : null;
  const occurredAt = iso(cur.completedAt, now);

  const critical = cur.distinctCritical ?? cur.criticalCount;
  const criticalLabel = cur.distinctCritical !== undefined ? 'critical problem' : 'critical issue';
  const fixListNote =
    cur.distinctProblems !== undefined ? ` The fix list groups them into ${plural(cur.distinctProblems, 'problem')}.` : '';
  if (critical > 0 || (delta !== null && delta <= -5)) {
    out.push({
      id: 'audit-score',
      kind: 'audit_score',
      severity: critical > 0 ? 'critical' : 'warning',
      audience: 'all',
      title:
        delta !== null && delta < 0
          ? `Site health dropped ${Math.abs(delta)} points to ${cur.healthScore}`
          : `Site health is ${cur.healthScore}/100 with ${plural(critical, criticalLabel)}`,
      detail: prev
        ? `${plural(cur.newIssuesCount, 'new page-level finding')}, ${plural(cur.fixedIssuesCount, 'fixed finding')} since the last audit.${fixListNote}`
        : `First full audit: ${plural(cur.newIssuesCount, 'page-level finding')}.${fixListNote}`,
      section: 'health',
      occurredAt,
    });
  } else if (delta !== null && delta >= 5) {
    out.push({
      id: 'audit-score',
      kind: 'audit_score',
      severity: 'positive',
      audience: 'all',
      title: `Site health improved ${delta} points to ${cur.healthScore}`,
      detail: `${plural(cur.fixedIssuesCount, 'issue')} fixed since the last audit.`,
      section: 'health',
      occurredAt,
    });
  }
  return out;
}

export interface SitemapSnapshotInput {
  totalUrls: number;
  addedUrls: string[];
  removedUrls: string[];
  brokenSample: Array<{ url: string; status: number }>;
  checkedAt: Date | string;
}

export function deriveSitemap(snap: SitemapSnapshotInput | null, now: Date): Insight[] {
  if (!snap) return [];
  const out: Insight[] = [];
  const at = iso(snap.checkedAt, now);
  if (snap.brokenSample.length > 0) {
    const first = snap.brokenSample[0]!;
    out.push({
      id: 'sitemap-broken',
      kind: 'sitemap_broken',
      severity: 'critical',
      audience: 'agency',
      title: `${plural(snap.brokenSample.length, 'sitemap URL')} return errors`,
      detail: `e.g. ${pathOf(first.url)} → HTTP ${first.status}. Search engines are being sent to broken pages.`,
      section: 'health?view=indexing',
      occurredAt: at,
    });
  }
  if (snap.removedUrls.length > 0) {
    out.push({
      id: 'sitemap-removed',
      kind: 'sitemap_removed',
      severity: 'warning',
      audience: 'agency',
      title: `${plural(snap.removedUrls.length, 'URL')} disappeared from the sitemap`,
      detail: `e.g. ${pathOf(snap.removedUrls[0]!)}. Check this was intentional and redirects are in place.`,
      section: 'health?view=indexing',
      occurredAt: at,
    });
  }
  return out;
}

export interface DriftInput {
  targetUrl: string;
  driftDetected: boolean;
  findings: number;
  lastCheckedAt: Date | string;
}

export function deriveDrift(rows: DriftInput[], now: Date): Insight[] {
  const drifted = rows.filter((r) => r.driftDetected);
  if (drifted.length === 0) return [];
  const latest = drifted.reduce((a, b) => (new Date(a.lastCheckedAt) > new Date(b.lastCheckedAt) ? a : b));
  return [
    {
      id: 'seo-drift',
      kind: 'seo_drift',
      severity: 'critical',
      audience: 'agency',
      title: `SEO tags changed on ${plural(drifted.length, 'page')}`,
      detail: `${pathOf(latest.targetUrl)} no longer matches its locked baseline (title, canonical, robots, H1 or schema).`,
      section: 'health?view=indexing',
      occurredAt: iso(latest.lastCheckedAt, now),
    },
  ];
}

export interface GeoRunInput {
  monitorId: string;
  promptText: string;
  engine: string;
  brandMentioned: boolean;
  checkedAt: Date | string;
}

const ENGINE_LABEL: Record<string, string> = {
  google_aio: 'Google AI Overviews',
  gemini: 'Gemini',
  claude: 'Claude',
  perplexity: 'Perplexity',
};

/** Compares the two most recent runs per (prompt, engine). */
export function deriveGeoCitations(runs: GeoRunInput[], now: Date): Insight[] {
  const groups = new Map<string, GeoRunInput[]>();
  for (const r of runs) {
    const k = `${r.monitorId}|${r.engine}`;
    const list = groups.get(k) ?? [];
    list.push(r);
    groups.set(k, list);
  }
  const lost: GeoRunInput[] = [];
  const gained: GeoRunInput[] = [];
  for (const list of groups.values()) {
    const [cur, prev] = [...list].sort((a, b) => new Date(b.checkedAt).getTime() - new Date(a.checkedAt).getTime());
    if (!cur || !prev) continue;
    if (prev.brandMentioned && !cur.brandMentioned) lost.push(cur);
    if (!prev.brandMentioned && cur.brandMentioned) gained.push(cur);
  }
  const out: Insight[] = [];
  const describe = (r: GeoRunInput) => `"${r.promptText}" on ${ENGINE_LABEL[r.engine] ?? r.engine}`;
  if (lost.length > 0) {
    out.push({
      id: 'ai-lost',
      kind: 'ai_citation_lost',
      severity: 'warning',
      audience: 'all',
      title: `No longer mentioned in ${plural(lost.length, 'AI answer')}`,
      detail: `e.g. ${describe(lost[0]!)}.`,
      section: 'geo',
      occurredAt: iso(lost[0]!.checkedAt, now),
    });
  }
  if (gained.length > 0) {
    out.push({
      id: 'ai-gained',
      kind: 'ai_citation_gained',
      severity: 'positive',
      audience: 'all',
      title: `Now mentioned in ${plural(gained.length, 'more AI answer')}`,
      detail: `e.g. ${describe(gained[0]!)}.`,
      section: 'geo',
      occurredAt: iso(gained[0]!.checkedAt, now),
    });
  }
  return out;
}

export interface CompetitorChangeInput {
  competitorDomain: string;
  label: string;
  diffSummary: string;
  capturedAt: Date | string;
}

export function deriveCompetitorChanges(rows: CompetitorChangeInput[], now: Date): Insight[] {
  if (rows.length === 0) return [];
  const latest = rows[0]!;
  return [
    {
      id: 'competitor-change',
      kind: 'competitor_change',
      severity: 'info',
      audience: 'agency',
      title: `${plural(rows.length, 'competitor page')} changed this week`,
      detail: `${latest.competitorDomain}${latest.label ? ` (${latest.label})` : ''}: ${latest.diffSummary || 'content updated'}.`,
      section: 'geo',
      occurredAt: iso(latest.capturedAt, now),
    },
  ];
}

export interface SnippetInput {
  query: string;
  competitorOwnerDomain: string | null;
  clientOwnsSnippet: boolean;
  capturedAt: Date | string;
}

export function deriveSnippets(rows: SnippetInput[], now: Date): Insight[] {
  // Latest snapshot per query only
  const latest = new Map<string, SnippetInput>();
  for (const r of rows) {
    const p = latest.get(r.query);
    if (!p || new Date(r.capturedAt) > new Date(p.capturedAt)) latest.set(r.query, r);
  }
  const lostToCompetitors = [...latest.values()].filter((r) => !r.clientOwnsSnippet && r.competitorOwnerDomain);
  if (lostToCompetitors.length === 0) return [];
  const ex = lostToCompetitors[0]!;
  return [
    {
      id: 'snippet-competitor',
      kind: 'snippet_competitor',
      severity: 'warning',
      audience: 'agency',
      title: `Competitors own the featured snippet for ${plural(lostToCompetitors.length, 'query', 'queries')}`,
      detail: `"${ex.query}" is held by ${ex.competitorOwnerDomain}.`,
      section: '',
      occurredAt: iso(ex.capturedAt, now),
    },
  ];
}

export interface TaskInput {
  id: string;
  title: string;
  status: string;
  source: string;
  approvalStatus: string;
  hasPublishPayload: boolean;
  clientVisible: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function deriveTasks(rows: TaskInput[], now: Date, windowDays = 7): Insight[] {
  const out: Insight[] = [];
  const since = now.getTime() - windowDays * 86_400_000;
  const open = rows.filter((t) => t.status !== 'done');

  const changes = open.filter((t) => t.approvalStatus === 'changes_requested');
  if (changes.length > 0) {
    out.push({
      id: 'approval-changes',
      kind: 'approval_changes_requested',
      severity: 'warning',
      audience: 'agency',
      title: `Client requested changes on ${plural(changes.length, 'task')}`,
      detail: `e.g. "${changes[0]!.title}".`,
      section: 'action-plan',
      occurredAt: iso(changes[0]!.updatedAt, now),
    });
  }
  const ready = open.filter((t) => t.approvalStatus === 'approved' && t.hasPublishPayload);
  if (ready.length > 0) {
    out.push({
      id: 'approval-ready',
      kind: 'approval_ready',
      severity: 'info',
      audience: 'agency',
      title: `${plural(ready.length, 'approved change')} ready to publish`,
      detail: `e.g. "${ready[0]!.title}". Publish it from Action Plan → Publishing.`,
      section: 'action-plan',
      occurredAt: iso(ready[0]!.updatedAt, now),
    });
  }
  const awaiting = open.filter(
    (t) => t.clientVisible && t.hasPublishPayload && t.approvalStatus === 'pending'
  );
  if (awaiting.length > 0) {
    out.push({
      id: 'approval-awaiting',
      kind: 'approval_awaiting',
      severity: 'info',
      audience: 'all',
      title: `${plural(awaiting.length, 'website change')} waiting for client approval`,
      detail: `e.g. "${awaiting[0]!.title}".`,
      section: '',
      occurredAt: iso(awaiting[0]!.updatedAt, now),
    });
  }
  const decay = rows.filter(
    (t) => t.source === 'content_decay' && new Date(t.createdAt).getTime() >= since
  );
  if (decay.length > 0) {
    out.push({
      id: 'decay-tasks',
      kind: 'decay_tasks',
      severity: 'info',
      audience: 'agency',
      title: `Autopilot created ${plural(decay.length, 'content refresh task')}`,
      detail: `Pages that lost more than 20% of clicks, e.g. "${decay[0]!.title}".`,
      section: 'action-plan',
      occurredAt: iso(decay[0]!.createdAt, now),
    });
  }
  return out;
}

export interface PublishLogInput {
  targetUrl: string;
  status: 'published' | 'failed';
  errorMessage: string | null;
  createdAt: Date | string;
}

export function derivePublishing(rows: PublishLogInput[], now: Date): Insight[] {
  const out: Insight[] = [];
  const ok = rows.filter((r) => r.status === 'published');
  const failed = rows.filter((r) => r.status === 'failed');
  if (failed.length > 0) {
    out.push({
      id: 'cms-failed',
      kind: 'cms_failed',
      severity: 'critical',
      audience: 'agency',
      title: `${plural(failed.length, 'CMS publish', 'CMS publishes')} failed`,
      detail: `${pathOf(failed[0]!.targetUrl)}: ${failed[0]!.errorMessage ?? 'unknown error'}`,
      section: 'action-plan',
      occurredAt: iso(failed[0]!.createdAt, now),
    });
  }
  if (ok.length > 0) {
    out.push({
      id: 'cms-published',
      kind: 'cms_published',
      severity: 'positive',
      audience: 'all',
      title: `${plural(ok.length, 'SEO update')} published to the website`,
      detail: `Latest: ${pathOf(ok[0]!.targetUrl)}. Tracked on the traffic chart.`,
      section: '',
      occurredAt: iso(ok[0]!.createdAt, now),
    });
  }
  return out;
}

export interface ReportInput {
  title: string;
  publishedAt: Date | string | null;
}

export function deriveReports(rows: ReportInput[], now: Date): Insight[] {
  const r = rows.find((x) => x.publishedAt);
  if (!r) return [];
  return [
    {
      id: 'report-published',
      kind: 'report_published',
      severity: 'info',
      audience: 'all',
      title: `New report published: ${r.title}`,
      section: 'reports',
      occurredAt: iso(r.publishedAt, now),
    },
  ];
}

export interface MonitoringCoverageInput {
  hasCompletedAudit: boolean;
  geoPromptCount: number;
  sitemapWatcherOn: boolean;
  driftBaselineCount: number;
}

/**
 * Honest empty states: a quiet feed only means something when monitoring is running.
 * Lists what is not set up yet (agency only), so "nothing to report" is never misleading.
 */
export function deriveMonitoringGaps(c: MonitoringCoverageInput, now: Date): Insight[] {
  const gaps: string[] = [];
  if (!c.hasCompletedAudit) gaps.push('no site audit has run');
  if (c.geoPromptCount === 0) gaps.push('no AI answer prompts are tracked');
  if (!c.sitemapWatcherOn) gaps.push('the sitemap watcher is off');
  if (c.driftBaselineCount === 0) gaps.push('no pages have an SEO drift baseline');
  if (gaps.length === 0) return [];
  return [
    {
      id: 'monitoring-gaps',
      kind: 'monitoring_gaps',
      severity: 'info',
      audience: 'agency',
      title: `Monitoring is incomplete: ${gaps.length} of 4 checks not set up`,
      detail: `${gaps.join(', ').replace(/^./, (ch) => ch.toUpperCase())}. Insights here only cover what is monitored.`,
      section: 'health',
      occurredAt: now.toISOString(),
    },
  ];
}
