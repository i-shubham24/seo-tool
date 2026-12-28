import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadDbConfig,
  resolveBearerTenantContext,
  type TenantContext,
} from "../src/config.js";
import type { QueryableClient, TenantDbRunner } from "../src/db.js";
import {
  executeGetAuditDiff,
  executeGetBacklinkOpportunities,
  executeGetCachedKeywordGaps,
  executeGetDecliningPages,
  executeGetGscCannibalization,
  executeGetGscStrikingDistance,
  executeGetPlatformIncidents,
  executeGetProjectOverview,
  executeGetSecurityAudit,
  executeGetSecurityChecklist,
  executeGetSeoOutcomes,
  executeGetSeoTasks,
  executeListProjects,
} from "../src/tools.js";

const PROJECT_A1 = "11111111-1111-4111-8111-111111111111";
const PROJECT_B1 = "22222222-2222-4222-8222-222222222222";

const ORG_A_CLIENT: TenantContext = {
  orgId: "org_a",
  userId: "user_viewer_a1",
  role: "client_viewer",
};

const ORG_A_ANALYST: TenantContext = {
  orgId: "org_a",
  userId: "user_analyst_a",
  role: "agency_analyst",
};

function createMockRunner(
  handler: (sql: string, values: unknown[] | undefined, ctx: TenantContext) => unknown[]
): { runner: TenantDbRunner; calls: Array<{ sql: string; values?: unknown[]; ctx: TenantContext }> } {
  const calls: Array<{ sql: string; values?: unknown[]; ctx: TenantContext }> = [];

  const runner: TenantDbRunner = async (ctx, fn) => {
    const client: QueryableClient = {
      async query(text, values) {
        calls.push({ sql: text, values, ctx });
        const rows = handler(text, values, ctx);
        return { rows: rows as never[], rowCount: rows.length };
      },
    };
    return fn(client);
  };

  return { runner, calls };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("@seo/mcp config & auth guards", () => {
  it("refuses privileged DATABASE_URL roles and migrator equality", () => {
    expect(() =>
      loadDbConfig({ DATABASE_URL: "postgresql://seo_migrator:pw@localhost:5432/db" })
    ).toThrow(/privileged DB role/i);

    expect(() =>
      loadDbConfig({
        DATABASE_URL: "postgresql://seo_app_user:pw@localhost:5432/db",
        DATABASE_MIGRATION_URL: "postgresql://seo_app_user:pw@localhost:5432/db",
      })
    ).toThrow(/matches DATABASE_MIGRATION_URL/i);

    expect(
      loadDbConfig({ DATABASE_URL: "postgresql://seo_app_user:pw@localhost:5432/db" })
        .poolMax
    ).toBe(5);
  });

  it("resolves bearer tokens securely and rejects invalid/missing headers", () => {
    const registry = {
      tok_org_a_super_secret_123456: ORG_A_CLIENT,
    };

    expect(resolveBearerTenantContext(undefined, registry)).toBeNull();
    expect(resolveBearerTenantContext("Basic abc", registry)).toBeNull();
    expect(resolveBearerTenantContext("Bearer wrong_token_0000", registry)).toBeNull();
    expect(
      resolveBearerTenantContext("Bearer tok_org_a_super_secret_123456", registry)
    ).toEqual(ORG_A_CLIENT);
  });
});

describe("@seo/mcp read-only tools & tenant isolation", () => {
  it("returns zero outbound fetch calls across all 5 tools", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("MCP server must never perform outbound HTTP requests.");
    });

    const { runner } = createMockRunner((sql) => {
      if (sql.includes("FROM projects")) {
        return [
          {
            id: PROJECT_A1,
            organization_id: "org_a",
            name: "Alpha Site",
            domain: "https://alpha.example",
            normalized_domain: "alpha.example",
            gsc_property_uri: "sc-domain:alpha.example",
            ga4_property_id: "properties/123",
            bing_site_url: null,
            target_country: "US",
            target_language: "en",
            is_active: true,
          },
        ];
      }
      if (sql.includes("FROM gsc_daily_metrics")) {
        return [
          {
            recent_clicks: 1200,
            prev_clicks: 1000,
            recent_impressions: 30000,
            prev_impressions: 28000,
            recent_avg_position: 8.4,
            prev_avg_position: 9.7,
          },
        ];
      }
      if (sql.includes("FROM ga4_daily_metrics")) {
        return [
          {
            recent_sessions: 1500,
            prev_sessions: 1300,
            recent_engaged: 950,
            prev_engaged: 800,
            recent_conversions: 42,
            prev_conversions: 35,
          },
        ];
      }
      if (sql.includes("FROM project_competitors")) {
        return [{ normalized_domain: "rival.example", competitor_domain: "rival.example" }];
      }
      if (sql.includes("FROM global_domain_cache")) {
        return [
          {
            normalized_domain: "alpha.example",
            country: "GL",
            open_page_rank: "4.60",
            opr_rank_integer: "99000",
            opr_history_json: [],
            organic_traffic_est: 4200,
            referring_domains_count: 180,
            provider: "openpagerank",
            fetched_at: "2026-12-01T03:00:00Z",
          },
        ];
      }
      if (sql.includes("FROM audit_runs")) {
        return [
          {
            id: "run-2",
            engine: "squirrelscan",
            status: "completed",
            completed_at: "2026-12-10T02:00:00Z",
            created_at: "2026-12-10T01:55:00Z",
            pages_crawled: 120,
            health_score: 88,
            geo_score: 74,
            critical_count: 1,
            warning_count: 4,
            info_count: 6,
            new_issues_count: 1,
            fixed_issues_count: 3,
            orphan_pages_count: 2,
            has_llms_txt: true,
            cwv_snapshot_json: {},
            category_scores_json: { technical: 90 },
            error_message: null,
          },
        ];
      }
      if (sql.includes("FROM v_gsc_keyword_cannibalization")) {
        return [
          {
            query: "seo audit tool",
            competing_url_count: 2,
            total_impressions: 640,
            total_clicks: 25,
            competing_pages_json: [],
          },
        ];
      }
      if (sql.includes("FROM v_gsc_declining_pages")) {
        return [
          {
            page: "https://alpha.example/old-guide",
            recent_clicks: 40,
            prev_clicks: 80,
            click_delta: -40,
            click_change_pct: "-50.0",
            recent_impressions: 900,
            prev_impressions: 1200,
            recent_avg_position: "11.20",
            prev_avg_position: "6.40",
            position_delta: "4.80",
          },
        ];
      }
      if (sql.includes("FROM global_competitor_gap_cache")) {
        return [
          {
            gap_type: "keyword_intersection",
            domain_a: "alpha.example",
            domain_b: "rival.example",
            country: "US",
            language: "en",
            results_json: [{ keyword: "free seo audit", volume: 1900 }],
            provider: "dataforseo",
            fetched_at: "2026-12-05T00:00:00Z",
            expires_at: "2027-01-04T00:00:00Z",
          },
        ];
      }
      if (sql.includes("FROM content_briefs")) {
        return [
          {
            id: "brief-1",
            target_keyword: "free seo audit",
            country: "US",
            language: "en",
            core_eeat_score: 82,
            model_used: "claude-sonnet-5-5",
            structured_brief_json: {
              searchIntent: "commercial_investigation",
              targetWordCountRange: "1,500-1,900 words",
            },
            created_at: "2026-12-06T00:00:00Z",
          },
        ];
      }
      return [{ count: "1" }];
    });

    const r1 = await executeGetProjectOverview(runner, ORG_A_CLIENT, { project_id: PROJECT_A1 });
    const r2 = await executeGetAuditDiff(runner, ORG_A_CLIENT, { project_id: PROJECT_A1 });
    const r3 = await executeGetGscCannibalization(runner, ORG_A_CLIENT, { project_id: PROJECT_A1 });
    const r4 = await executeGetDecliningPages(runner, ORG_A_CLIENT, { project_id: PROJECT_A1 });
    const r5 = await executeGetCachedKeywordGaps(runner, ORG_A_CLIENT, { project_id: PROJECT_A1 });

    for (const res of [r1, r2, r3, r4, r5]) {
      expect(res.isError).toBeUndefined();
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    const overview = JSON.parse((r1.content[0] as { text: string }).text);
    expect(overview.gsc28dVsPrior28d.clicksDelta).toBe(200);
    expect(overview.authorityBenchmark.client.openPageRank).toBe(4.6);

    const gaps = JSON.parse((r5.content[0] as { text: string }).text);
    expect(gaps.cachedOnly).toBe(true);
    expect(gaps.cachedCompetitorGaps[0].domainB).toBe("rival.example");
    expect(gaps.savedContentBriefs[0].targetKeyword).toBe("free seo audit");
  });

  it("blocks Org B project access BEFORE touching global_competitor_gap_cache", async () => {
    const { runner, calls } = createMockRunner(() => []);
    const res = await executeGetCachedKeywordGaps(runner, ORG_A_CLIENT, {
      project_id: PROJECT_B1,
    });

    expect(res.isError).toBe(true);
    expect(calls.some((c) => c.sql.includes("global_competitor_gap_cache"))).toBe(false);
    expect(calls.some((c) => c.sql.includes("content_briefs"))).toBe(false);
  });

  it("redacts raw failed audit error_message for client roles while showing it to agency staff", async () => {
    const { runner } = createMockRunner((sql) => {
      if (sql.includes("FROM projects")) {
        return [
          {
            id: PROJECT_A1,
            organization_id: "org_a",
            name: "Alpha",
            domain: "https://alpha.example",
            normalized_domain: "alpha.example",
            gsc_property_uri: null,
            ga4_property_id: null,
            bing_site_url: null,
            target_country: "US",
            target_language: "en",
            is_active: true,
          },
        ];
      }
      if (sql.includes("ORDER BY created_at DESC")) {
        return [
          {
            id: "run-failed",
            status: "failed",
            created_at: "2026-12-12T00:00:00Z",
            completed_at: "2026-12-12T00:01:00Z",
            error_message: "SquirrelScan exit code 3: Cloudflare WAF blocked crawler",
          },
        ];
      }
      if (sql.includes("status = 'completed'")) {
        return [
          {
            id: "run-ok",
            engine: "squirrelscan",
            status: "completed",
            completed_at: "2026-12-05T00:00:00Z",
            created_at: "2026-12-05T00:00:00Z",
            pages_crawled: 90,
            health_score: 82,
            geo_score: 70,
            critical_count: 2,
            warning_count: 5,
            info_count: 4,
            new_issues_count: 0,
            fixed_issues_count: 1,
            orphan_pages_count: 1,
            has_llms_txt: false,
            cwv_snapshot_json: {},
            category_scores_json: {},
            error_message: null,
          },
        ];
      }
      return [];
    });

    const clientView = JSON.parse(
      ((await executeGetAuditDiff(runner, ORG_A_CLIENT, { project_id: PROJECT_A1 }))
        .content[0] as { text: string }).text
    );
    const agencyView = JSON.parse(
      ((await executeGetAuditDiff(runner, ORG_A_ANALYST, { project_id: PROJECT_A1 }))
        .content[0] as { text: string }).text
    );

    expect(clientView.latestAttempt.notice).not.toContain("SquirrelScan");
    expect(agencyView.latestAttempt.notice).toContain("exit code 3");
  });

  it("executes list_projects, get_seo_tasks, get_gsc_striking_distance, and get_backlink_opportunities", async () => {
    const { runner } = createMockRunner((sql) => {
      if (sql.includes("FROM projects p")) {
        return [
          {
            id: PROJECT_A1,
            name: "Aurex",
            domain: "https://aurextruckparts.com.au",
            normalized_domain: "aurextruckparts.com.au",
            target_country: "AU",
            target_language: "en",
            is_active: true,
            health_score: 88,
            geo_score: 82,
          },
        ];
      }
      if (sql.includes("WHERE id = $1")) {
        return [
          {
            id: PROJECT_A1,
            organization_id: "org_a",
            name: "Aurex",
            domain: "https://aurextruckparts.com.au",
            normalized_domain: "aurextruckparts.com.au",
            gsc_property_uri: "sc-domain:aurextruckparts.com.au",
            ga4_property_id: "properties/565881078",
            bing_site_url: null,
            target_country: "AU",
            target_language: "en",
            is_active: true,
          },
        ];
      }
      if (sql.includes("FROM seo_tasks")) {
        return [{ id: "t1", title: "Fix H1", priority: "high", status: "todo" }];
      }
      if (sql.includes("FROM gsc_daily_metrics")) {
        return [{ query: "truck parts", page_url: "/parts", impressions: 200, clicks: 8, avg_position: 11.4 }];
      }
      return [];
    });

    const listRes = await executeListProjects(runner, ORG_A_ANALYST, {});
    expect(listRes.isError).toBeUndefined();
    expect(JSON.parse((listRes.content[0] as { text: string }).text).projects).toHaveLength(1);

    const tasksRes = await executeGetSeoTasks(runner, ORG_A_ANALYST, { project_id: PROJECT_A1 });
    expect(JSON.parse((tasksRes.content[0] as { text: string }).text).tasks).toHaveLength(1);

    const sdRes = await executeGetGscStrikingDistance(runner, ORG_A_ANALYST, { project_id: PROJECT_A1 });
    expect(JSON.parse((sdRes.content[0] as { text: string }).text).strikingDistanceKeywords).toHaveLength(1);

    const blRes = await executeGetBacklinkOpportunities(runner, ORG_A_ANALYST, { project_id: PROJECT_A1 });
    expect(blRes.isError).toBeUndefined();
  });

  it("restricts get_security_audit and get_security_checklist strictly to agency_super_admin", async () => {
    const ORG_A_SUPER: TenantContext = {
      orgId: "org_a",
      userId: "user-super",
      role: "agency_super_admin",
    };

    const { runner } = createMockRunner((sql) => {
      if (sql.includes("WHERE id = $1")) {
        return [
          {
            id: PROJECT_A1,
            organization_id: "org_a",
            name: "Aurex",
            domain: "https://aurextruckparts.com.au",
            normalized_domain: "aurextruckparts.com.au",
            gsc_property_uri: null,
            ga4_property_id: null,
            bing_site_url: null,
            target_country: "AU",
            target_language: "en",
            is_active: true,
          },
        ];
      }
      if (sql.includes("FROM security_audit_runs")) {
        return [
          {
            id: "sec-run-1",
            scan_type: "live",
            overall_score: 88,
            grade: "A",
            critical_count: 0,
            high_count: 1,
            medium_count: 0,
            category_scores_json: { tlsDns: 100 },
            completed_at: "2026-12-27T00:00:00Z",
          },
        ];
      }
      if (sql.includes("FROM security_audit_issues")) {
        return [
          {
            id: "iss-1",
            category: "headers_cookies",
            rule_id: "missing-csp",
            cwe_id: "CWE-693",
            owasp_ref: "A05:2021",
            severity: "high",
            status: "open",
            url_or_file: "https://aurextruckparts.com.au/",
            line_number: null,
            title: "Missing CSP header",
            evidence_masked: "content-security-policy: <absent>",
            recommendation: "Add CSP",
            ai_fix_json: null,
          },
        ];
      }
      if (sql.includes("FROM security_checklist_items")) {
        return [
          {
            checklist_scope: "production_103",
            item_key: "prod-050",
            item_number: 50,
            section: "Security",
            title: "XSS",
            verification_mode: "auto_live",
            status: "warn",
            evidence_summary: "Missing CSP",
          },
        ];
      }
      return [];
    });

    // Analyst & Client must be rejected
    for (const forbiddenCtx of [ORG_A_ANALYST, ORG_A_CLIENT]) {
      const a = await executeGetSecurityAudit(runner, forbiddenCtx, { project_id: PROJECT_A1 });
      const c = await executeGetSecurityChecklist(runner, forbiddenCtx, { project_id: PROJECT_A1 });
      expect(a.isError).toBe(true);
      expect(c.isError).toBe(true);
    }

    // Super admin reads findings & checklist cleanly
    const secAudit = await executeGetSecurityAudit(runner, ORG_A_SUPER, { project_id: PROJECT_A1 });
    expect(secAudit.isError).toBeUndefined();
    const auditBody = JSON.parse((secAudit.content[0] as { text: string }).text);
    expect(auditBody.latestRun.grade).toBe("A");
    expect(auditBody.openFindings[0].ruleId).toBe("missing-csp");

    const secCheck = await executeGetSecurityChecklist(runner, ORG_A_SUPER, { project_id: PROJECT_A1 });
    expect(secCheck.isError).toBeUndefined();
    const checkBody = JSON.parse((secCheck.content[0] as { text: string }).text);
    expect(checkBody.items[0].itemKey).toBe("prod-050");
  });

  it("blocks non-super-admins on get_platform_incidents while serving SEO outcomes cleanly", async () => {
    const ORG_A_SUPER: TenantContext = {
      orgId: "org_a",
      userId: "user_super_a",
      role: "agency_super_admin",
    };
    const { runner } = createMockRunner((sql) => {
      if (sql.includes("FROM projects")) {
        return [
          {
            id: PROJECT_A1,
            organization_id: "org_a",
            name: "Alpha",
            domain: "alpha.example",
            normalized_domain: "alpha.example",
            gsc_property_uri: null,
            ga4_property_id: null,
            bing_site_url: null,
            target_country: "US",
            target_language: "en",
            is_active: true,
          },
        ];
      }
      if (sql.includes("FROM platform_incidents")) {
        return [
          {
            id: "inc-1",
            suite: "security",
            source: "worker_exception",
            severity: "high",
            route_or_worker: "security-worker",
            masked_message: "Timeout on clone",
            occurrence_count: 2,
            status: "open",
            last_seen_at: "2026-12-27T00:00:00Z",
          },
        ];
      }
      if (sql.includes("FROM evolve_proposals")) return [];
      if (sql.includes("FROM seo_outcome_ledger")) {
        return [
          {
            change_category: "title_meta",
            target_url: "https://alpha.example/",
            baseline_clicks: 100,
            post_clicks: 155,
            baseline_position: "12.00",
            post_position: "7.50",
            effectiveness_score: 79,
            verdict: "win",
            measured_at: "2026-12-27T00:00:00Z",
          },
        ];
      }
      return [];
    });

    const forbiddenIncidents = await executeGetPlatformIncidents(runner, ORG_A_CLIENT, {});
    expect(forbiddenIncidents.isError).toBe(true);

    const okIncidents = await executeGetPlatformIncidents(runner, ORG_A_SUPER, {});
    expect(okIncidents.isError).toBeUndefined();
    const incJson = JSON.parse((okIncidents.content[0] as { text: string }).text);
    expect(incJson.incidents[0].route_or_worker).toBe("security-worker");

    const okSeo = await executeGetSeoOutcomes(runner, ORG_A_CLIENT, { project_id: PROJECT_A1 });
    expect(okSeo.isError).toBeUndefined();
    const seoJson = JSON.parse((okSeo.content[0] as { text: string }).text);
    expect(seoJson.outcomes[0].verdict).toBe("win");
  });
});
