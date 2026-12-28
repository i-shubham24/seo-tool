import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { TenantContext } from "./config.js";
import type { QueryableClient, TenantDbRunner } from "./db.js";

// ---------------------------------------------------------------------------
// Input Schemas
// ---------------------------------------------------------------------------
export const ListProjectsInputSchema = {
  include_inactive: z
    .boolean()
    .default(false)
    .describe("Include inactive/archived projects (default false)"),
};

export const ProjectIdInputSchema = {
  project_id: z.string().uuid().describe("Website project UUID"),
};

export const LimitedProjectInputSchema = {
  project_id: z.string().uuid().describe("Website project UUID"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(25)
    .describe("Maximum rows to return (1-100, default 25)"),
};

// ---------------------------------------------------------------------------
// Shared Row Types (snake_case from /docs/03_DATABASE_SCHEMA.sql)
// ---------------------------------------------------------------------------
interface ProjectRow {
  id: string;
  organization_id: string;
  name: string;
  domain: string;
  normalized_domain: string;
  gsc_property_uri: string | null;
  ga4_property_id: string | null;
  bing_site_url: string | null;
  target_country: string;
  target_language: string;
  is_active: boolean;
}

interface GscWindowRow {
  recent_clicks: number;
  prev_clicks: number;
  recent_impressions: number;
  prev_impressions: number;
  recent_avg_position: number | null;
  prev_avg_position: number | null;
}

interface Ga4WindowRow {
  recent_sessions: number | null;
  prev_sessions: number | null;
  recent_engaged: number | null;
  prev_engaged: number | null;
  recent_conversions: number | null;
  prev_conversions: number | null;
}

interface DomainCacheRow {
  normalized_domain: string;
  country: string;
  open_page_rank: string | null;
  opr_rank_integer: string | null;
  opr_history_json: unknown;
  organic_traffic_est: number | null;
  referring_domains_count: number | null;
  provider: string;
  fetched_at: string;
}

interface AuditRunRow {
  id: string;
  engine: string;
  status: string;
  completed_at: string | null;
  created_at: string;
  pages_crawled: number;
  health_score: number | null;
  geo_score: number | null;
  critical_count: number;
  warning_count: number;
  info_count: number;
  new_issues_count: number;
  fixed_issues_count: number;
  orphan_pages_count: number;
  has_llms_txt: boolean | null;
  cwv_snapshot_json: Record<string, unknown>;
  category_scores_json: Record<string, unknown>;
  error_message: string | null;
}

interface AuditIssueRow {
  id: string;
  rule_id: string;
  category: string;
  severity: string;
  diff_status: string;
  url: string;
  title: string;
  description: string | null;
  recommendation: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function isAgencyStaff(ctx: TenantContext): boolean {
  return ctx.role === "agency_super_admin" || ctx.role === "agency_analyst";
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(2));
}

function roundOrNull(value: number | string | null, decimals = 2): number | null {
  if (value === null || value === undefined) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Number(num.toFixed(decimals));
}

function jsonOk(payload: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
  };
}

function jsonError(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ error: message }) }],
  };
}

async function fetchAccessibleProject(
  client: QueryableClient,
  projectId: string
): Promise<ProjectRow | null> {
  const res = await client.query<ProjectRow>(
    `SELECT
       id, organization_id, name, domain, normalized_domain,
       gsc_property_uri, ga4_property_id, bing_site_url,
       target_country, target_language, is_active
     FROM projects
     WHERE id = $1
     LIMIT 1`,
    [projectId]
  );
  return res.rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Tool 1: get_project_overview
// ---------------------------------------------------------------------------
export async function executeGetProjectOverview(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string }
): Promise<CallToolResult> {
  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const [
      gscRes,
      ga4Res,
      competitorsRes,
      kwCountRes,
      bingRes,
      latestAuditRes,
      cannibCountRes,
      decayCountRes,
    ] = await Promise.all([
      client.query<GscWindowRow>(
        `SELECT
           COALESCE(SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
                             THEN clicks ELSE 0 END), 0)::INTEGER AS recent_clicks,
           COALESCE(SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
                             THEN clicks ELSE 0 END), 0)::INTEGER AS prev_clicks,
           COALESCE(SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
                             THEN impressions ELSE 0 END), 0)::INTEGER AS recent_impressions,
           COALESCE(SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
                             THEN impressions ELSE 0 END), 0)::INTEGER AS prev_impressions,
           SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
                    THEN avg_position * impressions ELSE 0 END)
             / NULLIF(SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
                               THEN impressions ELSE 0 END), 0) AS recent_avg_position,
           SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
                    THEN avg_position * impressions ELSE 0 END)
             / NULLIF(SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
                               THEN impressions ELSE 0 END), 0) AS prev_avg_position
         FROM gsc_daily_metrics
         WHERE project_id = $1
           AND metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 3)`,
        [project.id]
      ),
      client.query<Ga4WindowRow>(
        `SELECT
           SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
                    THEN organic_sessions ELSE NULL END)::INTEGER AS recent_sessions,
           SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
                    THEN organic_sessions ELSE NULL END)::INTEGER AS prev_sessions,
           SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
                    THEN engaged_sessions ELSE NULL END)::INTEGER AS recent_engaged,
           SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
                    THEN engaged_sessions ELSE NULL END)::INTEGER AS prev_engaged,
           SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
                    THEN conversions ELSE NULL END)::INTEGER AS recent_conversions,
           SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
                    THEN conversions ELSE NULL END)::INTEGER AS prev_conversions
         FROM ga4_daily_metrics
         WHERE project_id = $1
           AND metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 3)`,
        [project.id]
      ),
      client.query<{ normalized_domain: string; competitor_domain: string }>(
        `SELECT normalized_domain, competitor_domain
         FROM project_competitors
         WHERE project_id = $1 AND is_active = TRUE
         ORDER BY normalized_domain ASC`,
        [project.id]
      ),
      client.query<{ count: string }>(
        `SELECT COUNT(*)::TEXT AS count
         FROM tracked_keywords
         WHERE project_id = $1 AND is_active = TRUE`,
        [project.id]
      ),
      client.query<{
        snapshot_date: string;
        referring_domains_count: number;
        total_links_count: number;
      }>(
        `SELECT snapshot_date::TEXT AS snapshot_date, referring_domains_count, total_links_count
         FROM bing_backlink_snapshots
         WHERE project_id = $1
         ORDER BY snapshot_date DESC
         LIMIT 1`,
        [project.id]
      ),
      client.query<AuditRunRow>(
        `SELECT
           id, engine, status, completed_at::TEXT, created_at::TEXT,
           pages_crawled, health_score, geo_score,
           critical_count, warning_count, info_count,
           new_issues_count, fixed_issues_count, orphan_pages_count,
           has_llms_txt, cwv_snapshot_json, category_scores_json, error_message
         FROM audit_runs
         WHERE project_id = $1 AND status = 'completed'
         ORDER BY completed_at DESC NULLS LAST, created_at DESC
         LIMIT 1`,
        [project.id]
      ),
      client.query<{ count: string }>(
        `SELECT COUNT(*)::TEXT AS count
         FROM v_gsc_keyword_cannibalization
         WHERE project_id = $1`,
        [project.id]
      ),
      client.query<{ count: string }>(
        `SELECT COUNT(*)::TEXT AS count
         FROM v_gsc_declining_pages
         WHERE project_id = $1`,
        [project.id]
      ),
    ]);

    const competitorDomains = competitorsRes.rows.map((r) => r.normalized_domain);
    const allDomains = Array.from(new Set([project.normalized_domain, ...competitorDomains]));

    // Zone B authority benchmark: prefer target_country, then 'GL', then most recent fresh entry
    const authorityRes = await client.query<DomainCacheRow>(
      `SELECT DISTINCT ON (normalized_domain)
         normalized_domain, country, open_page_rank::TEXT, opr_rank_integer::TEXT,
         opr_history_json, organic_traffic_est, referring_domains_count,
         provider, fetched_at::TEXT
       FROM global_domain_cache
       WHERE normalized_domain = ANY($1::text[])
         AND expires_at > NOW()
       ORDER BY
         normalized_domain,
         CASE WHEN country = $2 THEN 0 WHEN country = 'GL' THEN 1 ELSE 2 END,
         fetched_at DESC`,
      [allDomains, project.target_country.trim().toUpperCase()]
    );

    const gsc = gscRes.rows[0] ?? {
      recent_clicks: 0,
      prev_clicks: 0,
      recent_impressions: 0,
      prev_impressions: 0,
      recent_avg_position: null,
      prev_avg_position: null,
    };

    const recentCtr =
      gsc.recent_impressions > 0 ? gsc.recent_clicks / gsc.recent_impressions : 0;
    const prevCtr =
      gsc.prev_impressions > 0 ? gsc.prev_clicks / gsc.prev_impressions : 0;

    const ga4 = ga4Res.rows[0];
    const hasGa4 = ga4 && (ga4.recent_sessions !== null || ga4.prev_sessions !== null);
    const latestAudit = latestAuditRes.rows[0] ?? null;

    const authorityByDomain = new Map(
      authorityRes.rows.map((row) => [row.normalized_domain, row])
    );

    const clientAuthority = authorityByDomain.get(project.normalized_domain) ?? null;

    return jsonOk({
      project: {
        id: project.id,
        name: project.name,
        domain: project.domain,
        normalizedDomain: project.normalized_domain,
        targetCountry: project.target_country.trim(),
        targetLanguage: project.target_language,
        isActive: project.is_active,
        integrationsConfigured: {
          gsc: Boolean(project.gsc_property_uri),
          ga4: Boolean(project.ga4_property_id),
          bing: Boolean(project.bing_site_url),
        },
        trackedKeywordsCount: Number(kwCountRes.rows[0]?.count ?? 0),
        activeCompetitors: competitorDomains,
      },
      gsc28dVsPrior28d: {
        clicks: gsc.recent_clicks,
        prevClicks: gsc.prev_clicks,
        clicksDelta: gsc.recent_clicks - gsc.prev_clicks,
        clicksPctChange: pctChange(gsc.recent_clicks, gsc.prev_clicks),
        impressions: gsc.recent_impressions,
        prevImpressions: gsc.prev_impressions,
        impressionsPctChange: pctChange(gsc.recent_impressions, gsc.prev_impressions),
        ctr: Number((recentCtr * 100).toFixed(2)),
        prevCtr: Number((prevCtr * 100).toFixed(2)),
        avgPosition: roundOrNull(gsc.recent_avg_position),
        prevAvgPosition: roundOrNull(gsc.prev_avg_position),
        cannibalizedQueriesCount: Number(cannibCountRes.rows[0]?.count ?? 0),
        decliningPagesCount: Number(decayCountRes.rows[0]?.count ?? 0),
        note: "Trailing 28d offset by 3-day Search Console reporting lag.",
      },
      ga4Organic28dVsPrior28d: hasGa4
        ? {
            organicSessions: ga4.recent_sessions ?? 0,
            prevOrganicSessions: ga4.prev_sessions ?? 0,
            sessionsPctChange: pctChange(
              ga4.recent_sessions ?? 0,
              ga4.prev_sessions ?? 0
            ),
            engagedSessions: ga4.recent_engaged ?? 0,
            conversions: ga4.recent_conversions ?? 0,
          }
        : null,
      authorityBenchmark: {
        client: clientAuthority
          ? {
              domain: clientAuthority.normalized_domain,
              openPageRank: roundOrNull(clientAuthority.open_page_rank),
              referringDomainsCount: clientAuthority.referring_domains_count,
              organicTrafficEst: clientAuthority.organic_traffic_est,
              fetchedAt: clientAuthority.fetched_at,
            }
          : null,
        competitors: competitorDomains.map((dom) => {
          const entry = authorityByDomain.get(dom);
          return {
            domain: dom,
            openPageRank: entry ? roundOrNull(entry.open_page_rank) : null,
            referringDomainsCount: entry?.referring_domains_count ?? null,
            organicTrafficEst: entry?.organic_traffic_est ?? null,
            fetchedAt: entry?.fetched_at ?? null,
          };
        }),
      },
      bingBacklinks: bingRes.rows[0]
        ? {
            snapshotDate: bingRes.rows[0].snapshot_date,
            referringDomainsCount: bingRes.rows[0].referring_domains_count,
            totalLinksCount: bingRes.rows[0].total_links_count,
          }
        : null,
      latestSiteHealth: latestAudit
        ? {
            auditRunId: latestAudit.id,
            completedAt: latestAudit.completed_at,
            pagesCrawled: latestAudit.pages_crawled,
            healthScore: latestAudit.health_score,
            geoScore: latestAudit.geo_score,
            hasLlmsTxt: latestAudit.has_llms_txt,
            criticalCount: latestAudit.critical_count,
            warningCount: latestAudit.warning_count,
            infoCount: latestAudit.info_count,
            newIssuesCount: latestAudit.new_issues_count,
            fixedIssuesCount: latestAudit.fixed_issues_count,
            orphanPagesCount: latestAudit.orphan_pages_count,
          }
        : null,
    });
  });
}

// ---------------------------------------------------------------------------
// Tool 2: get_audit_diff
// ---------------------------------------------------------------------------
export async function executeGetAuditDiff(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string }
): Promise<CallToolResult> {
  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const [latestAnyRes, completedRes] = await Promise.all([
      client.query<{
        id: string;
        status: string;
        created_at: string;
        completed_at: string | null;
        error_message: string | null;
      }>(
        `SELECT id, status, created_at::TEXT, completed_at::TEXT, error_message
         FROM audit_runs
         WHERE project_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [project.id]
      ),
      client.query<AuditRunRow>(
        `SELECT
           id, engine, status, completed_at::TEXT, created_at::TEXT,
           pages_crawled, health_score, geo_score,
           critical_count, warning_count, info_count,
           new_issues_count, fixed_issues_count, orphan_pages_count,
           has_llms_txt, cwv_snapshot_json, category_scores_json, error_message
         FROM audit_runs
         WHERE project_id = $1 AND status = 'completed'
         ORDER BY completed_at DESC NULLS LAST, created_at DESC
         LIMIT 2`,
        [project.id]
      ),
    ]);

    const latestAttempt = latestAnyRes.rows[0] ?? null;
    const [current, previous] = completedRes.rows;

    if (!current) {
      return jsonOk({
        projectId: project.id,
        latestAttempt: latestAttempt
          ? {
              id: latestAttempt.id,
              status: latestAttempt.status,
              createdAt: latestAttempt.created_at,
              ...(isAgencyStaff(ctx) && latestAttempt.error_message
                ? { errorMessage: latestAttempt.error_message }
                : {}),
            }
          : null,
        currentRun: null,
        previousRun: null,
        deltas: null,
        topActiveIssues: [],
        recentlyFixedSample: [],
      });
    }

    const [activeIssuesRes, fixedIssuesRes] = await Promise.all([
      client.query<AuditIssueRow>(
        `SELECT id, rule_id, category, severity, diff_status, url, title, description, recommendation
         FROM audit_issues
         WHERE audit_run_id = $1 AND diff_status <> 'fixed'
         ORDER BY
           CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
           CASE diff_status WHEN 'new' THEN 0 ELSE 1 END,
           rule_id ASC
         LIMIT 25`,
        [current.id]
      ),
      client.query<AuditIssueRow>(
        `SELECT id, rule_id, category, severity, diff_status, url, title, description, recommendation
         FROM audit_issues
         WHERE audit_run_id = $1 AND diff_status = 'fixed'
         ORDER BY
           CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
           rule_id ASC
         LIMIT 10`,
        [current.id]
      ),
    ]);

    return jsonOk({
      projectId: project.id,
      latestAttempt: latestAttempt
        ? {
            id: latestAttempt.id,
            status: latestAttempt.status,
            createdAt: latestAttempt.created_at,
            completedAt: latestAttempt.completed_at,
            ...(latestAttempt.status === "failed"
              ? {
                  notice: isAgencyStaff(ctx)
                    ? latestAttempt.error_message ?? "Latest audit run failed."
                    : "Most recent scheduled audit did not complete; showing last completed baseline.",
                }
              : {}),
          }
        : null,
      currentRun: {
        id: current.id,
        completedAt: current.completed_at,
        pagesCrawled: current.pages_crawled,
        healthScore: current.health_score,
        geoScore: current.geo_score,
        hasLlmsTxt: current.has_llms_txt,
        orphanPagesCount: current.orphan_pages_count,
        criticalCount: current.critical_count,
        warningCount: current.warning_count,
        infoCount: current.info_count,
        newIssuesCount: current.new_issues_count,
        fixedIssuesCount: current.fixed_issues_count,
        categoryScores: current.category_scores_json,
        cwvSnapshot: current.cwv_snapshot_json,
      },
      previousRun: previous
        ? {
            id: previous.id,
            completedAt: previous.completed_at,
            pagesCrawled: previous.pages_crawled,
            healthScore: previous.health_score,
            geoScore: previous.geo_score,
            criticalCount: previous.critical_count,
            warningCount: previous.warning_count,
            infoCount: previous.info_count,
          }
        : null,
      deltas: previous
        ? {
            healthScoreDelta:
              current.health_score !== null && previous.health_score !== null
                ? current.health_score - previous.health_score
                : null,
            geoScoreDelta:
              current.geo_score !== null && previous.geo_score !== null
                ? current.geo_score - previous.geo_score
                : null,
            criticalDelta: current.critical_count - previous.critical_count,
            warningDelta: current.warning_count - previous.warning_count,
            pagesCrawledDelta: current.pages_crawled - previous.pages_crawled,
          }
        : null,
      topActiveIssues: activeIssuesRes.rows.map((row) => ({
        ruleId: row.rule_id,
        category: row.category,
        severity: row.severity,
        diffStatus: row.diff_status,
        url: row.url,
        title: row.title,
        description: row.description,
        recommendation: row.recommendation,
      })),
      recentlyFixedSample: fixedIssuesRes.rows.map((row) => ({
        ruleId: row.rule_id,
        category: row.category,
        severity: row.severity,
        url: row.url,
        title: row.title,
      })),
    });
  });
}

// ---------------------------------------------------------------------------
// Tool 3: get_gsc_cannibalization
// ---------------------------------------------------------------------------
export async function executeGetGscCannibalization(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  const limit = Math.max(1, Math.min(100, input.limit ?? 25));

  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const res = await client.query<{
      query: string;
      competing_url_count: number;
      total_impressions: number;
      total_clicks: number;
      competing_pages_json: unknown;
    }>(
      `SELECT
         query,
         competing_url_count,
         total_impressions,
         total_clicks,
         competing_pages_json
       FROM v_gsc_keyword_cannibalization
       WHERE project_id = $1
       ORDER BY total_impressions DESC, competing_url_count DESC
       LIMIT $2`,
      [project.id, limit]
    );

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      window: "trailing 30d (offset 3d lag)",
      count: res.rows.length,
      items: res.rows.map((row) => ({
        query: row.query,
        competingUrlCount: row.competing_url_count,
        totalImpressions: row.total_impressions,
        totalClicks: row.total_clicks,
        competingPages: row.competing_pages_json,
      })),
    });
  });
}

// ---------------------------------------------------------------------------
// Tool 4: get_declining_pages
// ---------------------------------------------------------------------------
export async function executeGetDecliningPages(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  const limit = Math.max(1, Math.min(100, input.limit ?? 25));

  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const res = await client.query<{
      page: string;
      recent_clicks: number;
      prev_clicks: number;
      click_delta: number;
      click_change_pct: string | null;
      recent_impressions: number;
      prev_impressions: number;
      recent_avg_position: string | null;
      prev_avg_position: string | null;
      position_delta: string | null;
    }>(
      `SELECT
         page,
         recent_clicks,
         prev_clicks,
         click_delta,
         click_change_pct::TEXT,
         recent_impressions,
         prev_impressions,
         recent_avg_position::TEXT,
         prev_avg_position::TEXT,
         position_delta::TEXT
       FROM v_gsc_declining_pages
       WHERE project_id = $1
       ORDER BY click_delta ASC, position_delta DESC NULLS LAST
       LIMIT $2`,
      [project.id, limit]
    );

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      window: "recent 28d vs prior 28d (offset 3d lag)",
      count: res.rows.length,
      items: res.rows.map((row) => ({
        page: row.page,
        recentClicks: row.recent_clicks,
        prevClicks: row.prev_clicks,
        clickDelta: row.click_delta,
        clickChangePct: roundOrNull(row.click_change_pct, 1),
        recentImpressions: row.recent_impressions,
        prevImpressions: row.prev_impressions,
        recentAvgPosition: roundOrNull(row.recent_avg_position, 2),
        prevAvgPosition: roundOrNull(row.prev_avg_position, 2),
        positionDelta: roundOrNull(row.position_delta, 2),
      })),
    });
  });
}

// ---------------------------------------------------------------------------
// Tool 5: get_cached_keyword_gaps
// Reads Zone B cache STRICTLY for (project domain, active project competitors)
// plus this project's own saved content_briefs. Never triggers live APIs.
// ---------------------------------------------------------------------------
export async function executeGetCachedKeywordGaps(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  const limit = Math.max(1, Math.min(100, input.limit ?? 25));

  return runner(ctx, async (client) => {
    // Verify project ownership under RLS BEFORE inspecting any Zone B cache rows.
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const [competitorsRes, briefsRes] = await Promise.all([
      client.query<{ normalized_domain: string }>(
        `SELECT normalized_domain
         FROM project_competitors
         WHERE project_id = $1 AND is_active = TRUE
         ORDER BY normalized_domain ASC`,
        [project.id]
      ),
      client.query<{
        id: string;
        target_keyword: string;
        country: string;
        language: string;
        core_eeat_score: number | null;
        model_used: string;
        structured_brief_json: Record<string, unknown>;
        created_at: string;
      }>(
        `SELECT
           id, target_keyword, country, language, core_eeat_score,
           model_used, structured_brief_json, created_at::TEXT
         FROM content_briefs
         WHERE project_id = $1
         ORDER BY created_at DESC
         LIMIT $2`,
        [project.id, limit]
      ),
    ]);

    const competitorDomains = competitorsRes.rows.map((r) => r.normalized_domain);

    let cachedGaps: Array<{
      gapType: string;
      domainA: string;
      domainB: string;
      country: string;
      language: string;
      provider: string;
      fetchedAt: string;
      expiresAt: string;
      resultsCount: number;
      resultsSample: unknown;
    }> = [];

    if (competitorDomains.length > 0) {
      const gapRes = await client.query<{
        gap_type: string;
        domain_a: string;
        domain_b: string;
        country: string;
        language: string;
        results_json: unknown;
        provider: string;
        fetched_at: string;
        expires_at: string;
      }>(
        `SELECT
           gap_type, domain_a, domain_b, country, language,
           results_json, provider, fetched_at::TEXT, expires_at::TEXT
         FROM global_competitor_gap_cache
         WHERE expires_at > NOW()
           AND (
             (domain_a = $1 AND domain_b = ANY($2::text[]))
             OR (domain_b = $1 AND domain_a = ANY($2::text[]))
           )
         ORDER BY fetched_at DESC
         LIMIT $3`,
        [project.normalized_domain, competitorDomains, limit]
      );

      cachedGaps = gapRes.rows.map((row) => {
        const rawResults = row.results_json;
        const resultsCount = Array.isArray(rawResults) ? rawResults.length : 0;
        const resultsSample = Array.isArray(rawResults)
          ? rawResults.slice(0, limit)
          : rawResults;

        return {
          gapType: row.gap_type,
          domainA: row.domain_a,
          domainB: row.domain_b,
          country: row.country.trim(),
          language: row.language,
          provider: row.provider,
          fetchedAt: row.fetched_at,
          expiresAt: row.expires_at,
          resultsCount,
          resultsSample,
        };
      });
    }

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      activeCompetitors: competitorDomains,
      cachedOnly: true,
      cachedCompetitorGaps: cachedGaps,
      savedContentBriefs: briefsRes.rows.map((b) => ({
        id: b.id,
        targetKeyword: b.target_keyword,
        country: b.country.trim(),
        language: b.language,
        coreEeatScore: b.core_eeat_score,
        searchIntent:
          typeof b.structured_brief_json?.searchIntent === "string"
            ? b.structured_brief_json.searchIntent
            : null,
        targetWordCountRange:
          typeof b.structured_brief_json?.targetWordCountRange === "string"
            ? b.structured_brief_json.targetWordCountRange
            : null,
        modelUsed: b.model_used,
        createdAt: b.created_at,
      })),
    });
  });
}

// ---------------------------------------------------------------------------
// MCP Server Tool Registration
// ---------------------------------------------------------------------------
const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export function registerSeoTools(
  server: McpServer,
  runner: TenantDbRunner,
  ctx: TenantContext
): void {
  server.registerTool(
    "get_project_overview",
    {
      title: "Get Project Overview",
      description:
        "Returns read-only SEO overview for a single accessible project: 28d vs prior 28d GSC & GA4 deltas, OpenPageRank vs active competitors, Bing backlink counts, and latest completed site health snapshot.",
      inputSchema: ProjectIdInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetProjectOverview(runner, ctx, args)
  );

  server.registerTool(
    "get_audit_diff",
    {
      title: "Get Site Audit Regression Diff",
      description:
        "Compares the latest completed technical & GEO site audit against the prior completed run, returning score deltas, Core Web Vitals, new/fixed counts, top 25 active issues, and a sample of resolved issues.",
      inputSchema: ProjectIdInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetAuditDiff(runner, ctx, args)
  );

  server.registerTool(
    "get_gsc_cannibalization",
    {
      title: "Get GSC Keyword Cannibalization",
      description:
        "Reads v_gsc_keyword_cannibalization (security_invoker RLS) to identify trailing-30d queries where 2+ URLs compete for meaningful impression share.",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetGscCannibalization(runner, ctx, args)
  );

  server.registerTool(
    "get_declining_pages",
    {
      title: "Get Declining Pages (Content Decay)",
      description:
        "Reads v_gsc_declining_pages (security_invoker RLS) comparing recent 28d vs prior 28d to surface URLs losing clicks or average search position.",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetDecliningPages(runner, ctx, args)
  );

  server.registerTool(
    "get_cached_keyword_gaps",
    {
      title: "Get Cached Keyword Gaps & Content Briefs",
      description:
        "Returns previously cached competitor keyword/backlink gaps strictly for the project domain and its active competitors, plus this project's saved content brief summaries. Triggers no live external API calls.",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetCachedKeywordGaps(runner, ctx, args)
  );

  server.registerTool(
    "get_v2_growth_snapshot",
    {
      title: "Get V2 Keyword Clusters, GEO SoV & Crawl Budget Snapshot",
      description:
        "Returns read-only V2 project intelligence across keyword_clusters, geo_prompt_runs (Share-of-Voice), bulk_cwv_snapshots, bot_log_analyses, and growth_playbook_artifacts strictly under RLS.",
      inputSchema: ProjectIdInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetV2GrowthSnapshot(runner, ctx, args)
  );

  server.registerTool(
    "list_projects",
    {
      title: "List Accessible SEO Projects",
      description:
        "Lists accessible website projects (id, name, domain, normalized_domain, target_country, target_language, latest health_score) under RLS so agents can resolve project_id by domain.",
      inputSchema: ListProjectsInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeListProjects(runner, ctx, args)
  );

  server.registerTool(
    "get_seo_tasks",
    {
      title: "Get SEO Action Plan Tasks",
      description:
        "Returns prioritized SEO tasks (title, category, priority, status, approval_status, target_url, target_keyword, description, publish_payload_json) for coding agents to implement.",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetSeoTasks(runner, ctx, args)
  );

  server.registerTool(
    "get_gsc_striking_distance",
    {
      title: "Get GSC Striking-Distance Keywords & Content Grades",
      description:
        "Returns trailing 28d GSC queries ranking at position #4-#25 with high impressions (quick-win pages) plus latest E-E-A-T content grade reports under RLS.",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetGscStrikingDistance(runner, ctx, args)
  );

  server.registerTool(
    "get_backlink_opportunities",
    {
      title: "Get Cached Backlink Opportunities & Broken Links",
      description:
        "Returns cached competitor backlink summaries/gaps, top linked pages with broken backlinks, and saved broken-link outreach prospects ($0, no live external API calls).",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetBacklinkOpportunities(runner, ctx, args)
  );

  server.registerTool(
    "get_security_audit",
    {
      title: "Get Latest Security Audit Findings & Score (Super Admin Only)",
      description:
        "Read-only access to the latest completed security & code hardening scan, score, category breakdown, and open findings (masked evidence + Gemini remediation patches) for coding agents to fix.",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetSecurityAudit(runner, ctx, args)
  );

  server.registerTool(
    "get_security_checklist",
    {
      title: "Get 103-Point Pre-Launch & Architecture Security Checklist (Super Admin Only)",
      description:
        "Read-only access to failing, warning, and pending 103-point pre-launch checklist and architecture/resilience items under RLS.",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetSecurityChecklist(runner, ctx, args)
  );

  server.registerTool(
    "get_platform_incidents",
    {
      title: "Get Platform Runtime Incidents & Evolve Proposals (Super Admin Only)",
      description:
        "Read-only access to deduplicated runtime HTTP 500/worker errors, learned security false-positive feedback, and autonomous patch proposals.",
      inputSchema: {
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetPlatformIncidents(runner, ctx, args)
  );

  server.registerTool(
    "get_seo_outcomes",
    {
      title: "Get SEO Action Plan Outcome Calibration Telemetry",
      description:
        "Read-only access to measured 14-day pre/post Search Console click, CTR, and ranking position deltas per completed SEO task.",
      inputSchema: LimitedProjectInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args) => executeGetSeoOutcomes(runner, ctx, args)
  );
}

export async function executeGetV2GrowthSnapshot(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string }
): Promise<CallToolResult> {
  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError(
        "Project not found or not accessible under current tenant scope."
      );
    }

    const [clustersRes, geoRes, cwvRes, logsRes, artifactsRes] = await Promise.all([
      client.query<{
        id: string;
        cluster_name: string;
        primary_intent: string;
        pillar_page_recommendation: string;
      }>(
        `SELECT id, cluster_name, primary_intent, pillar_page_recommendation
         FROM keyword_clusters
         WHERE project_id = $1
         ORDER BY created_at DESC
         LIMIT 10`,
        [project.id]
      ),
      client.query<{
        total_checks: string;
        brand_mentions: string;
      }>(
        `SELECT
           COUNT(*)::TEXT AS total_checks,
           COUNT(*) FILTER (WHERE brand_mentioned = TRUE)::TEXT AS brand_mentions
         FROM geo_prompt_runs
         WHERE project_id = $1`,
        [project.id]
      ),
      client.query<{
        template_group: string;
        performance_score: number | null;
        lcp_ms: number | null;
      }>(
        `SELECT template_group, performance_score, lcp_ms
         FROM bulk_cwv_snapshots
         WHERE project_id = $1
         ORDER BY checked_at DESC
         LIMIT 8`,
        [project.id]
      ),
      client.query<{
        bot_requests_count: number;
        wasted_crawl_pct: string;
      }>(
        `SELECT bot_requests_count, wasted_crawl_pct::TEXT
         FROM bot_log_analyses
         WHERE project_id = $1
         ORDER BY analyzed_at DESC
         LIMIT 1`,
        [project.id]
      ),
      client.query<{
        id: string;
        artifact_type: string;
        target_topic: string;
      }>(
        `SELECT id, artifact_type, target_topic
         FROM growth_playbook_artifacts
         WHERE project_id = $1
         ORDER BY created_at DESC
         LIMIT 10`,
        [project.id]
      ),
    ]);

    const totalChecks = Number(geoRes.rows[0]?.total_checks ?? 0);
    const brandMentions = Number(geoRes.rows[0]?.brand_mentions ?? 0);
    const sovPct =
      totalChecks > 0 ? Math.round((brandMentions / totalChecks) * 100) : 0;

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      keywordClusters: clustersRes.rows,
      geoShareOfVoice: {
        totalChecks,
        brandMentions,
        shareOfVoicePct: sovPct,
      },
      latestTemplateCwv: cwvRes.rows,
      latestBotLog: logsRes.rows[0] ?? null,
      growthArtifacts: artifactsRes.rows,
    });
  });
}

export async function executeListProjects(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { include_inactive?: boolean }
): Promise<CallToolResult> {
  const includeInactive = input.include_inactive ?? false;
  return runner(ctx, async (client) => {
    const res = await client.query<{
      id: string;
      name: string;
      domain: string;
      normalized_domain: string;
      target_country: string;
      target_language: string;
      is_active: boolean;
      health_score: number | null;
      geo_score: number | null;
    }>(
      `SELECT p.id, p.name, p.domain, p.normalized_domain,
              p.target_country, p.target_language, p.is_active,
              ar.health_score, ar.geo_score
       FROM projects p
       LEFT JOIN LATERAL (
         SELECT health_score, geo_score
         FROM audit_runs
         WHERE project_id = p.id AND status = 'completed'
         ORDER BY completed_at DESC NULLS LAST
         LIMIT 1
       ) ar ON TRUE
       WHERE ($1::boolean = TRUE OR p.is_active = TRUE)
       ORDER BY p.created_at DESC
       LIMIT 50`,
      [includeInactive]
    );
    return jsonOk({ projects: res.rows });
  });
}

export async function executeGetSeoTasks(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  const limit = input.limit ?? 25;
  const isClient = ctx.role.startsWith("client_");
  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const res = await client.query<{
      id: string;
      title: string;
      category: string;
      priority: string;
      status: string;
      approval_status: string;
      target_url: string | null;
      target_keyword: string | null;
      competitor_domain: string | null;
      week_bucket: string;
      description: string | null;
      publish_payload_json: unknown;
    }>(
      `SELECT id, title, category, priority, status, approval_status,
              target_url, target_keyword, competitor_domain, week_bucket,
              description, publish_payload_json
       FROM seo_tasks
       WHERE project_id = $1
         AND ($2::boolean = FALSE OR client_visible = TRUE)
       ORDER BY CASE status WHEN 'in_progress' THEN 1 WHEN 'todo' THEN 2 WHEN 'done' THEN 3 ELSE 4 END,
                CASE priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
                created_at DESC
       LIMIT $3`,
      [project.id, isClient, limit]
    );

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      tasks: res.rows,
    });
  });
}

export async function executeGetGscStrikingDistance(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  const limit = input.limit ?? 25;
  const isAgency = !ctx.role.startsWith("client_");
  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const gscRes = await client.query<{
      query: string;
      page_url: string;
      impressions: number;
      clicks: number;
      avg_position: number;
    }>(
      `SELECT query,
              page_url,
              SUM(impressions)::int AS impressions,
              SUM(clicks)::int AS clicks,
              ROUND((SUM(position * GREATEST(impressions, 1)) / NULLIF(SUM(GREATEST(impressions, 1)), 0))::numeric, 1)::float AS avg_position
       FROM gsc_daily_metrics
       WHERE project_id = $1
         AND metric_date >= CURRENT_DATE - INTERVAL '28 days'
         AND query IS NOT NULL
         AND page_url IS NOT NULL
       GROUP BY query, page_url
       HAVING (SUM(position * GREATEST(impressions, 1)) / NULLIF(SUM(GREATEST(impressions, 1)), 0)) BETWEEN 4 AND 25
          AND SUM(impressions) >= 10
       ORDER BY SUM(impressions) DESC
       LIMIT $2`,
      [project.id, limit]
    );

    const gradesRes = isAgency
      ? await client.query<{
          target_url: string;
          target_keyword: string;
          overall_score: number;
          eeat_score: number;
          readability_score: number;
          suggestions_json: unknown;
        }>(
          `SELECT target_url, target_keyword, overall_score, eeat_score,
                  readability_score, suggestions_json
           FROM content_grade_reports
           WHERE project_id = $1
           ORDER BY created_at DESC
           LIMIT 10`,
          [project.id]
        )
      : { rows: [] };

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      strikingDistanceKeywords: gscRes.rows,
      contentGrades: gradesRes.rows,
    });
  });
}

export async function executeGetBacklinkOpportunities(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  const limit = input.limit ?? 25;
  const isAgency = !ctx.role.startsWith("client_");
  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const compRes = await client.query<{ normalized_domain: string }>(
      `SELECT normalized_domain
       FROM project_competitors
       WHERE project_id = $1
       ORDER BY created_at ASC`,
      [project.id]
    );

    const allowedDomains = [
      project.normalized_domain,
      ...compRes.rows.map((r) => r.normalized_domain),
    ];

    const cacheRes = await client.query<DomainCacheRow>(
      `SELECT provider, endpoint, payload_json, fetched_at
       FROM global_domain_cache
       WHERE domain_hash = ANY($1::text[])
         AND provider = 'dataforseo'
         AND endpoint LIKE 'intel:bl_%'
         AND expires_at > NOW()
       ORDER BY fetched_at DESC
       LIMIT $2`,
      [allowedDomains, limit]
    );

    const prospectsRes = isAgency
      ? await client.query<{
          source_url: string;
          competitor_domain: string;
          broken_url: string;
          anchor_text: string;
          http_status: number;
          recommended_replacement_url: string;
          status: string;
        }>(
          `SELECT source_url, competitor_domain, broken_url, anchor_text,
                  http_status, recommended_replacement_url, status
           FROM backlink_outreach_prospects
           WHERE project_id = $1
           ORDER BY created_at DESC
           LIMIT $2`,
          [project.id, limit]
        )
      : { rows: [] };

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      cachedBacklinkIntel: cacheRes.rows,
      outreachProspects: prospectsRes.rows,
    });
  });
}

// ---------------------------------------------------------------------------
// Tool 11: get_security_audit (Super-Admin-Only Read-Only Access)
// ---------------------------------------------------------------------------
export async function executeGetSecurityAudit(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  if (ctx.role !== "agency_super_admin") {
    return jsonError("Forbidden: Security audit MCP tools require agency_super_admin role.");
  }
  const limit = Math.max(1, Math.min(100, input.limit ?? 25));

  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const runRes = await client.query<{
      id: string;
      scan_type: string;
      overall_score: number | null;
      grade: string | null;
      critical_count: number;
      high_count: number;
      medium_count: number;
      category_scores_json: Record<string, number>;
      completed_at: string | null;
    }>(
      `SELECT id, scan_type, overall_score, grade, critical_count, high_count, medium_count,
              category_scores_json, completed_at::TEXT
       FROM security_audit_runs
       WHERE project_id = $1 AND status = 'completed'
       ORDER BY completed_at DESC NULLS LAST, created_at DESC
       LIMIT 1`,
      [project.id]
    );

    const latestRun = runRes.rows[0] ?? null;
    if (!latestRun) {
      return jsonOk({
        projectId: project.id,
        domain: project.normalized_domain,
        latestRun: null,
        openFindings: [],
      });
    }

    const issuesRes = await client.query<{
      id: string;
      category: string;
      rule_id: string;
      cwe_id: string | null;
      owasp_ref: string | null;
      severity: string;
      status: string;
      url_or_file: string;
      line_number: number | null;
      title: string;
      evidence_masked: string | null;
      recommendation: string | null;
      ai_fix_json: unknown;
    }>(
      `SELECT id, category, rule_id, cwe_id, owasp_ref, severity, status,
              url_or_file, line_number, title, evidence_masked, recommendation, ai_fix_json
       FROM security_audit_issues
       WHERE run_id = $1 AND status = 'open'
       ORDER BY
         CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
         rule_id ASC
       LIMIT $2`,
      [latestRun.id, limit]
    );

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      latestRun: {
        id: latestRun.id,
        scanType: latestRun.scan_type,
        overallScore: latestRun.overall_score,
        grade: latestRun.grade,
        criticalCount: latestRun.critical_count,
        highCount: latestRun.high_count,
        mediumCount: latestRun.medium_count,
        categoryScores: latestRun.category_scores_json,
        completedAt: latestRun.completed_at,
      },
      openFindings: issuesRes.rows.map((r) => ({
        id: r.id,
        category: r.category,
        ruleId: r.rule_id,
        cweId: r.cwe_id,
        owaspRef: r.owasp_ref,
        severity: r.severity,
        urlOrFile: r.url_or_file,
        lineNumber: r.line_number,
        title: r.title,
        evidenceMasked: r.evidence_masked,
        recommendation: r.recommendation,
        aiFix: r.ai_fix_json ?? null,
      })),
    });
  });
}

// ---------------------------------------------------------------------------
// Tool 12: get_security_checklist (Super-Admin-Only Read-Only Access)
// ---------------------------------------------------------------------------
export async function executeGetSecurityChecklist(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  if (ctx.role !== "agency_super_admin") {
    return jsonError("Forbidden: Security checklist MCP tools require agency_super_admin role.");
  }
  const limit = Math.max(1, Math.min(100, input.limit ?? 50));

  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const itemsRes = await client.query<{
      checklist_scope: string;
      item_key: string;
      item_number: number | null;
      section: string;
      title: string;
      verification_mode: string;
      status: string;
      evidence_summary: string | null;
    }>(
      `SELECT checklist_scope, item_key, item_number, section, title,
              verification_mode, status, evidence_summary
       FROM security_checklist_items
       WHERE project_id = $1 AND status IN ('fail', 'warn', 'pending')
       ORDER BY
         CASE status WHEN 'fail' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END,
         item_number ASC NULLS LAST
       LIMIT $2`,
      [project.id, limit]
    );

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      actionableChecklistCount: itemsRes.rows.length,
      items: itemsRes.rows.map((r) => ({
        scope: r.checklist_scope,
        itemKey: r.item_key,
        itemNumber: r.item_number,
        section: r.section,
        title: r.title,
        verificationMode: r.verification_mode,
        status: r.status,
        evidenceSummary: r.evidence_summary,
      })),
    });
  });
}

// ---------------------------------------------------------------------------
// Tool 13: get_platform_incidents (Super-Admin-Only Self-Improving Telemetry)
// ---------------------------------------------------------------------------
export async function executeGetPlatformIncidents(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { limit?: number }
): Promise<CallToolResult> {
  if (ctx.role !== "agency_super_admin") {
    return jsonError("Forbidden: Evolve runtime incident tools require agency_super_admin role.");
  }
  const limit = Math.max(1, Math.min(50, input.limit ?? 20));

  return runner(ctx, async (client) => {
    const [incidentsRes, proposalsRes] = await Promise.all([
      client.query<{
        id: string;
        suite: string;
        source: string;
        severity: string;
        route_or_worker: string;
        masked_message: string;
        occurrence_count: number;
        status: string;
        last_seen_at: string;
      }>(
        `SELECT id, suite, source, severity, route_or_worker, masked_message,
                occurrence_count, status, last_seen_at::TEXT
         FROM platform_incidents
         ORDER BY last_seen_at DESC
         LIMIT $1`,
        [limit]
      ),
      client.query<{
        id: string;
        suite: string;
        proposal_kind: string;
        title: string;
        verification_status: string;
        created_at: string;
      }>(
        `SELECT id, suite, proposal_kind, title, verification_status, created_at::TEXT
         FROM evolve_proposals
         ORDER BY created_at DESC
         LIMIT $1`,
        [limit]
      ),
    ]);

    return jsonOk({
      incidents: incidentsRes.rows,
      proposals: proposalsRes.rows,
    });
  });
}

// ---------------------------------------------------------------------------
// Tool 14: get_seo_outcomes (Closed-Loop SEO Effectiveness Telemetry)
// ---------------------------------------------------------------------------
export async function executeGetSeoOutcomes(
  runner: TenantDbRunner,
  ctx: TenantContext,
  input: { project_id: string; limit?: number }
): Promise<CallToolResult> {
  const limit = Math.max(1, Math.min(100, input.limit ?? 25));

  return runner(ctx, async (client) => {
    const project = await fetchAccessibleProject(client, input.project_id);
    if (!project) {
      return jsonError("Project not found or not accessible under current tenant scope.");
    }

    const res = await client.query<{
      change_category: string;
      target_url: string | null;
      baseline_clicks: number;
      post_clicks: number;
      baseline_position: string;
      post_position: string;
      effectiveness_score: number;
      verdict: string;
      measured_at: string;
    }>(
      `SELECT change_category, target_url, baseline_clicks, post_clicks,
              baseline_position::TEXT, post_position::TEXT,
              effectiveness_score, verdict, measured_at::TEXT
       FROM seo_outcome_ledger
       WHERE project_id = $1
       ORDER BY measured_at DESC
       LIMIT $2`,
      [project.id, limit]
    );

    return jsonOk({
      projectId: project.id,
      domain: project.normalized_domain,
      outcomesCount: res.rows.length,
      outcomes: res.rows,
    });
  });
}
