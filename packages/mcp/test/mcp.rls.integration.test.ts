import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadDbConfig, type TenantContext } from "../src/config.js";
import { createMcpDatabase, type McpDatabase } from "../src/db.js";
import {
  executeGetAuditDiff,
  executeGetCachedKeywordGaps,
  executeGetDecliningPages,
  executeGetGscCannibalization,
  executeGetProjectOverview,
} from "../src/tools.js";

const { Pool: PgPool } = pg;

const RUN_LIVE = process.env.RUN_LIVE_DB_TESTS === "true";

// Deterministic test identifiers (isolated from Milestone 1 seed rows)
const ORG_A = "mcp_rls_org_a";
const ORG_B = "mcp_rls_org_b";

const USER_SUPER_ADMIN = "mcp_rls_user_super_admin";
const USER_ANALYST_A = "mcp_rls_user_analyst_a";
const USER_CLIENT_ADMIN_A = "mcp_rls_user_client_admin_a";
const USER_CLIENT_VIEWER_A1 = "mcp_rls_user_client_viewer_a1";

const PROJECT_A1 = "a1000000-0000-4000-8000-000000000001";
const PROJECT_A2 = "a2000000-0000-4000-8000-000000000002";
const PROJECT_B1 = "b1000000-0000-4000-8000-000000000001";

const AUDIT_A1_PREV = "a1100000-0000-4000-8000-000000000001";
const AUDIT_A1_CURR = "a1100000-0000-4000-8000-000000000002";
const AUDIT_A1_FAIL = "a1100000-0000-4000-8000-000000000003";
const AUDIT_B1_CURR = "b1100000-0000-4000-8000-000000000001";

const DOMAIN_A1 = "mcp-rls-alpha1.example";
const DOMAIN_A2 = "mcp-rls-alpha2.example";
const DOMAIN_B1 = "mcp-rls-beta1.example";
const RIVAL_A1 = "mcp-rls-rival-a1.example";
const RIVAL_B1 = "mcp-rls-rival-b1.example";

const CTX_SUPER_ADMIN: TenantContext = {
  orgId: ORG_A,
  userId: USER_SUPER_ADMIN,
  role: "agency_super_admin",
};

const CTX_ANALYST_A: TenantContext = {
  orgId: ORG_A,
  userId: USER_ANALYST_A,
  role: "agency_analyst",
};

const CTX_CLIENT_ADMIN_A: TenantContext = {
  orgId: ORG_A,
  userId: USER_CLIENT_ADMIN_A,
  role: "client_admin",
};

const CTX_CLIENT_VIEWER_A1: TenantContext = {
  orgId: ORG_A,
  userId: USER_CLIENT_VIEWER_A1,
  role: "client_viewer",
};

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function parseToolJson<T = Record<string, unknown>>(result: {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
}): T {
  const first = result.content[0];
  if (!first || first.type !== "text" || typeof first.text !== "string") {
    throw new Error("Expected JSON text content from MCP tool.");
  }
  return JSON.parse(first.text) as T;
}

const DOMAIN_HASHES = [
  sha256(`${DOMAIN_A1}:GL`),
  sha256(`${RIVAL_A1}:GL`),
  sha256(`${DOMAIN_B1}:GL`),
];

const GAP_HASH_A1 = sha256(
  `keyword_intersection:${DOMAIN_A1}:${RIVAL_A1}:US:en:100`
);
const GAP_HASH_B1 = sha256(
  `keyword_intersection:${DOMAIN_B1}:${RIVAL_B1}:US:en:100`
);

describe.skipIf(!RUN_LIVE)(
  "@seo/mcp live PostgreSQL 16 RLS isolation (as seo_app_user)",
  () => {
    let adminPool: pg.Pool;
    let mcpDb: McpDatabase;

    async function cleanupFixtures(pool: pg.Pool): Promise<void> {
      await pool.query(`DELETE FROM organization WHERE id = ANY($1::text[])`, [
        [ORG_A, ORG_B],
      ]);
      await pool.query(`DELETE FROM "user" WHERE id = ANY($1::text[])`, [
        [
          USER_SUPER_ADMIN,
          USER_ANALYST_A,
          USER_CLIENT_ADMIN_A,
          USER_CLIENT_VIEWER_A1,
        ],
      ]);
      await pool.query(
        `DELETE FROM global_domain_cache WHERE domain_hash = ANY($1::char(64)[])`,
        [DOMAIN_HASHES]
      );
      await pool.query(
        `DELETE FROM global_competitor_gap_cache WHERE gap_hash = ANY($1::char(64)[])`,
        [[GAP_HASH_A1, GAP_HASH_B1]]
      );
    }

    beforeAll(async () => {
      const migrationUrl = process.env.DATABASE_MIGRATION_URL?.trim();
      if (!migrationUrl) {
        throw new Error(
          "Set DATABASE_MIGRATION_URL (seo_migrator) and DATABASE_URL (seo_app_user) with RUN_LIVE_DB_TESTS=true."
        );
      }

      adminPool = new PgPool({ connectionString: migrationUrl });
      mcpDb = createMcpDatabase(loadDbConfig());

      // Confirm Milestone 5 additive cache table exists before seeding
      const gapTableCheck = await adminPool.query<{ exists: boolean }>(
        `SELECT to_regclass('public.global_competitor_gap_cache') IS NOT NULL AS exists`
      );
      if (!gapTableCheck.rows[0]?.exists) {
        throw new Error(
          "Missing table global_competitor_gap_cache. Run Milestone 5 DB migration (pnpm --filter @seo/db migrate) first."
        );
      }

      await cleanupFixtures(adminPool);

      // 1. Seed Orgs, Users, and Better Auth Memberships
      await adminPool.query(
        `INSERT INTO organization (id, name, slug, monthly_api_budget_cents)
         VALUES
           ($1, 'MCP RLS Org A', 'mcp-rls-org-a', 500),
           ($2, 'MCP RLS Org B', 'mcp-rls-org-b', 500)`,
        [ORG_A, ORG_B]
      );

      await adminPool.query(
        `INSERT INTO "user" (id, name, email, email_verified)
         VALUES
           ($1, 'Super Admin', 'mcp-rls-super@example.test', TRUE),
           ($2, 'Analyst A', 'mcp-rls-analyst-a@example.test', TRUE),
           ($3, 'Client Admin A', 'mcp-rls-cadmin-a@example.test', TRUE),
           ($4, 'Client Viewer A1', 'mcp-rls-viewer-a1@example.test', TRUE)`,
        [
          USER_SUPER_ADMIN,
          USER_ANALYST_A,
          USER_CLIENT_ADMIN_A,
          USER_CLIENT_VIEWER_A1,
        ]
      );

      await adminPool.query(
        `INSERT INTO member (id, organization_id, user_id, role)
         VALUES
           ('mcp_rls_mem_1', $1, $2, 'agency_super_admin'),
           ('mcp_rls_mem_2', $1, $3, 'agency_analyst'),
           ('mcp_rls_mem_3', $1, $4, 'client_admin'),
           ('mcp_rls_mem_4', $1, $5, 'client_viewer')`,
        [
          ORG_A,
          USER_SUPER_ADMIN,
          USER_ANALYST_A,
          USER_CLIENT_ADMIN_A,
          USER_CLIENT_VIEWER_A1,
        ]
      );

      // 2. Seed Projects (Org A has A1 + A2; Org B has B1)
      await adminPool.query(
        `INSERT INTO projects (id, organization_id, name, domain, normalized_domain, gsc_property_uri, ga4_property_id, target_country, target_language)
         VALUES
           ($1, $4, 'Alpha Site 1', 'https://' || $6, $6, 'sc-domain:' || $6, 'properties/101', 'US', 'en'),
           ($2, $4, 'Alpha Site 2', 'https://' || $7, $7, 'sc-domain:' || $7, NULL, 'US', 'en'),
           ($3, $5, 'Beta Site 1',  'https://' || $8, $8, 'sc-domain:' || $8, 'properties/201', 'US', 'en')`,
        [
          PROJECT_A1,
          PROJECT_A2,
          PROJECT_B1,
          ORG_A,
          ORG_B,
          DOMAIN_A1,
          DOMAIN_A2,
          DOMAIN_B1,
        ]
      );

      // Restrict client_viewer STRICTLY to Project A1 (NOT A2, NOT B1)
      await adminPool.query(
        `INSERT INTO project_member_access (organization_id, project_id, user_id)
         VALUES ($1, $2, $3)`,
        [ORG_A, PROJECT_A1, USER_CLIENT_VIEWER_A1]
      );

      // 3. Seed Sensitive Agency-Only Rows (Client roles must see 0 rows)
      await adminPool.query(
        `INSERT INTO project_integrations (organization_id, project_id, provider, encrypted_refresh_token, encryption_iv, encryption_auth_tag)
         VALUES ($1, $2, 'google_gsc', 'ciphertext', 'iv123', 'tag123')`,
        [ORG_A, PROJECT_A1]
      );

      await adminPool.query(
        `INSERT INTO api_usage_ledger (organization_id, project_id, user_id, provider, endpoint, queue_mode, estimated_cost_micro_usd, cache_hit)
         VALUES ($1, $2, $3, 'dataforseo', 'labs:domain_intersection', 'live', 10000, FALSE)`,
        [ORG_A, PROJECT_A1, USER_ANALYST_A]
      );

      // 4. Seed Competitors & Zone B Shared Caches
      await adminPool.query(
        `INSERT INTO project_competitors (organization_id, project_id, competitor_domain, normalized_domain, is_active)
         VALUES
           ($1, $2, $4, $4, TRUE),
           ($3, $5, $6, $6, TRUE)`,
        [ORG_A, PROJECT_A1, ORG_B, RIVAL_A1, PROJECT_B1, RIVAL_B1]
      );

      await adminPool.query(
        `INSERT INTO global_domain_cache (domain_hash, normalized_domain, country, open_page_rank, referring_domains_count, provider, expires_at)
         VALUES
           ($1, $4, 'GL', 5.20, 210, 'openpagerank', NOW() + INTERVAL '30 days'),
           ($2, $5, 'GL', 6.10, 480, 'openpagerank', NOW() + INTERVAL '30 days'),
           ($3, $6, 'GL', 4.40, 120, 'openpagerank', NOW() + INTERVAL '30 days')`,
        [
          DOMAIN_HASHES[0],
          DOMAIN_HASHES[1],
          DOMAIN_HASHES[2],
          DOMAIN_A1,
          RIVAL_A1,
          DOMAIN_B1,
        ]
      );

      await adminPool.query(
        `INSERT INTO global_competitor_gap_cache
           (gap_hash, gap_type, domain_a, domain_b, country, language, row_limit, results_json, raw_payload_json, provider, expires_at)
         VALUES
           ($1, 'keyword_intersection', $3, $4, 'US', 'en', 100, $7::jsonb, '{}'::jsonb, 'dataforseo', NOW() + INTERVAL '30 days'),
           ($2, 'keyword_intersection', $5, $6, 'US', 'en', 100, $8::jsonb, '{}'::jsonb, 'dataforseo', NOW() + INTERVAL '30 days')`,
        [
          GAP_HASH_A1,
          GAP_HASH_B1,
          DOMAIN_A1,
          RIVAL_A1,
          DOMAIN_B1,
          RIVAL_B1,
          JSON.stringify([{ keyword: "alpha secret gap keyword", volume: 1200 }]),
          JSON.stringify([{ keyword: "beta secret gap keyword", volume: 3400 }]),
        ]
      );

      // 5. Seed Content Briefs (Zone A — tenant-isolated)
      await adminPool.query(
        `INSERT INTO content_briefs
           (organization_id, project_id, target_keyword, country, language, core_eeat_score, brief_markdown, structured_brief_json, model_used)
         VALUES
           ($1, $2, 'alpha brief kw', 'US', 'en', 84, '# Alpha Brief', '{"searchIntent":"informational","targetWordCountRange":"1400-1800 words"}'::jsonb, 'claude-sonnet-5-5'),
           ($3, $4, 'beta brief kw',  'US', 'en', 79, '# Beta Brief',  '{"searchIntent":"transactional","targetWordCountRange":"900-1200 words"}'::jsonb, 'claude-sonnet-5-5')`,
        [ORG_A, PROJECT_A1, ORG_B, PROJECT_B1]
      );

      // 6. Seed GSC Metrics triggering BOTH v_gsc_keyword_cannibalization and v_gsc_declining_pages
      //    for A1, A2, and B1 (dates relative to CURRENT_DATE respecting 3-day lag)
      const gscProjects: Array<{ org: string; proj: string; domain: string; tag: string }> = [
        { org: ORG_A, proj: PROJECT_A1, domain: DOMAIN_A1, tag: "a1" },
        { org: ORG_A, proj: PROJECT_A2, domain: DOMAIN_A2, tag: "a2" },
        { org: ORG_B, proj: PROJECT_B1, domain: DOMAIN_B1, tag: "b1" },
      ];

      for (const p of gscProjects) {
        // Cannibalization rows: 2 URLs splitting 100 impressions (60% / 40%)
        await adminPool.query(
          `INSERT INTO gsc_daily_metrics
             (organization_id, project_id, metric_date, query, page, clicks, impressions, ctr, avg_position)
           VALUES
             ($1, $2, CURRENT_DATE - 6, $3, $4, 6, 60, 0.10, 5.0),
             ($1, $2, CURRENT_DATE - 6, $3, $5, 4, 40, 0.10, 7.5)`,
          [
            p.org,
            p.proj,
            `shared ${p.tag} query`,
            `https://${p.domain}/page-one`,
            `https://${p.domain}/page-two`,
          ]
        );

        // Declining page rows: prev 28d (50 clicks, pos 4.0) -> recent 28d (10 clicks, pos 9.5)
        await adminPool.query(
          `INSERT INTO gsc_daily_metrics
             (organization_id, project_id, metric_date, query, page, clicks, impressions, ctr, avg_position)
           VALUES
             ($1, $2, CURRENT_DATE - 40, $3, $4, 50, 500, 0.10, 4.0),
             ($1, $2, CURRENT_DATE - 10, $3, $4, 10, 300, 0.033, 9.5)`,
          [
            p.org,
            p.proj,
            `decaying ${p.tag} topic`,
            `https://${p.domain}/decaying-guide`,
          ]
        );
      }

      // 7. Seed Audit Runs (A1 has prev completed, curr completed, and latest failed; B1 has completed)
      await adminPool.query(
        `INSERT INTO audit_runs
           (id, organization_id, project_id, status, completed_at, pages_crawled, health_score, geo_score,
            critical_count, warning_count, info_count, new_issues_count, fixed_issues_count, has_llms_txt, error_message, created_at)
         VALUES
           ($1, $5, $7, 'completed', NOW() - INTERVAL '7 days', 100, 78, 65, 3, 5, 2, 3, 0, FALSE, NULL, NOW() - INTERVAL '7 days'),
           ($2, $5, $7, 'completed', NOW() - INTERVAL '2 days', 110, 86, 74, 1, 4, 2, 1, 2, TRUE,  NULL, NOW() - INTERVAL '2 days'),
           ($3, $5, $7, 'failed',    NOW() - INTERVAL '1 hour', 0,   NULL, NULL, 0, 0, 0, 0, 0, NULL, 'SquirrelScan exit code 3: WAF blocked', NOW() - INTERVAL '1 hour'),
           ($4, $6, $8, 'completed', NOW() - INTERVAL '2 days', 80,  91, 80, 0, 2, 1, 0, 1, TRUE,  NULL, NOW() - INTERVAL '2 days')`,
        [
          AUDIT_A1_PREV,
          AUDIT_A1_CURR,
          AUDIT_A1_FAIL,
          AUDIT_B1_CURR,
          ORG_A,
          ORG_B,
          PROJECT_A1,
          PROJECT_B1,
        ]
      );

      await adminPool.query(
        `INSERT INTO audit_issues
           (organization_id, project_id, audit_run_id, rule_id, category, severity, url, title, fingerprint_hash, diff_status)
         VALUES
           ($1, $2, $3, 'canonical-mismatch', 'technical', 'critical', 'https://' || $5 || '/pricing', 'Canonical mismatch', $7, 'new'),
           ($1, $2, $3, 'missing-h1', 'seo', 'warning', 'https://' || $5 || '/about', 'Missing H1', $8, 'fixed'),
           ($4, $6, $9, 'beta-only-issue', 'technical', 'critical', 'https://' || $10 || '/', 'Beta Critical Issue', $11, 'new')`,
        [
          ORG_A,
          PROJECT_A1,
          AUDIT_A1_CURR,
          ORG_B,
          DOMAIN_A1,
          PROJECT_B1,
          sha256(`canonical-mismatch:https://${DOMAIN_A1}/pricing`),
          sha256(`missing-h1:https://${DOMAIN_A1}/about`),
          AUDIT_B1_CURR,
          DOMAIN_B1,
          sha256(`beta-only-issue:https://${DOMAIN_B1}/`),
        ]
      );
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    afterAll(async () => {
      if (adminPool) {
        await cleanupFixtures(adminPool);
        await adminPool.end();
      }
      if (mcpDb) {
        await mcpDb.close();
      }
    });

    it("connects strictly as seo_app_user (NOBYPASSRLS) and enforces BEGIN READ ONLY", async () => {
      const identity = await mcpDb.runReadOnly(CTX_CLIENT_VIEWER_A1, async (client) => {
        const res = await client.query<{ current_user: string; rolbypassrls: boolean }>(
          `SELECT current_user, r.rolbypassrls
           FROM pg_roles r
           WHERE r.rolname = current_user`
        );
        return res.rows[0];
      });

      expect(identity?.current_user).toBe("seo_app_user");
      expect(identity?.rolbypassrls).toBe(false);

      // Attempting any write must fail with PostgreSQL 25006 (read_only_sql_transaction)
      await expect(
        mcpDb.runReadOnly(CTX_SUPER_ADMIN, async (client) => {
          await client.query(
            `UPDATE projects SET name = 'Tampered' WHERE id = $1`,
            [PROJECT_A1]
          );
        })
      ).rejects.toMatchObject({ code: "25006" });
    });

    it("enforces client_viewer project_member_access across all 5 tools with 0 external HTTP calls", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
        throw new Error("MCP tools must never make outbound HTTP requests.");
      });

      // --- Assigned Project A1: ALL 5 tools succeed ---
      const overviewA1 = await executeGetProjectOverview(
        mcpDb.runReadOnly,
        CTX_CLIENT_VIEWER_A1,
        { project_id: PROJECT_A1 }
      );
      const diffA1 = await executeGetAuditDiff(
        mcpDb.runReadOnly,
        CTX_CLIENT_VIEWER_A1,
        { project_id: PROJECT_A1 }
      );
      const cannibA1 = await executeGetGscCannibalization(
        mcpDb.runReadOnly,
        CTX_CLIENT_VIEWER_A1,
        { project_id: PROJECT_A1 }
      );
      const decayA1 = await executeGetDecliningPages(
        mcpDb.runReadOnly,
        CTX_CLIENT_VIEWER_A1,
        { project_id: PROJECT_A1 }
      );
      const gapsA1 = await executeGetCachedKeywordGaps(
        mcpDb.runReadOnly,
        CTX_CLIENT_VIEWER_A1,
        { project_id: PROJECT_A1 }
      );

      for (const r of [overviewA1, diffA1, cannibA1, decayA1, gapsA1]) {
        expect(r.isError).toBeUndefined();
      }

      const parsedOverview = parseToolJson<{
        project: { normalizedDomain: string };
        authorityBenchmark: { client: { openPageRank: number } };
      }>(overviewA1);
      expect(parsedOverview.project.normalizedDomain).toBe(DOMAIN_A1);
      expect(parsedOverview.authorityBenchmark.client.openPageRank).toBe(5.2);

      // Redacts internal SquirrelScan error details for client_viewer
      const parsedDiff = parseToolJson<{
        deltas: { healthScoreDelta: number };
        latestAttempt: { status: string; notice?: string };
        topActiveIssues: Array<{ ruleId: string }>;
      }>(diffA1);
      expect(parsedDiff.deltas.healthScoreDelta).toBe(8); // 86 - 78
      expect(parsedDiff.latestAttempt.status).toBe("failed");
      expect(parsedDiff.latestAttempt.notice).not.toContain("SquirrelScan");
      expect(parsedDiff.topActiveIssues.map((i) => i.ruleId)).toEqual([
        "canonical-mismatch",
      ]);

      const parsedCannib = parseToolJson<{ items: Array<{ query: string }> }>(cannibA1);
      expect(parsedCannib.items.map((i) => i.query)).toContain("shared a1 query");

      const parsedDecay = parseToolJson<{ items: Array<{ page: string }> }>(decayA1);
      expect(parsedDecay.items.map((i) => i.page)).toContain(
        `https://${DOMAIN_A1}/decaying-guide`
      );

      // Cached gaps & briefs strictly scoped to A1 (zero Org B leakage)
      const parsedGaps = parseToolJson<{
        cachedCompetitorGaps: Array<{ domainA: string; domainB: string }>;
        savedContentBriefs: Array<{ targetKeyword: string }>;
      }>(gapsA1);
      expect(parsedGaps.cachedCompetitorGaps).toHaveLength(1);
      expect(parsedGaps.cachedCompetitorGaps[0]?.domainB).toBe(RIVAL_A1);
      expect(parsedGaps.savedContentBriefs.map((b) => b.targetKeyword)).toEqual([
        "alpha brief kw",
      ]);

      // --- Unassigned Project A2 (same Org A) & Project B1 (Org B): ALL 5 tools blocked ---
      for (const forbiddenProjectId of [PROJECT_A2, PROJECT_B1]) {
        const results = await Promise.all([
          executeGetProjectOverview(mcpDb.runReadOnly, CTX_CLIENT_VIEWER_A1, {
            project_id: forbiddenProjectId,
          }),
          executeGetAuditDiff(mcpDb.runReadOnly, CTX_CLIENT_VIEWER_A1, {
            project_id: forbiddenProjectId,
          }),
          executeGetGscCannibalization(mcpDb.runReadOnly, CTX_CLIENT_VIEWER_A1, {
            project_id: forbiddenProjectId,
          }),
          executeGetDecliningPages(mcpDb.runReadOnly, CTX_CLIENT_VIEWER_A1, {
            project_id: forbiddenProjectId,
          }),
          executeGetCachedKeywordGaps(mcpDb.runReadOnly, CTX_CLIENT_VIEWER_A1, {
            project_id: forbiddenProjectId,
          }),
        ]);

        for (const res of results) {
          expect(res.isError).toBe(true);
        }
      }

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("allows client_admin & agency_analyst across Org A (A1 + A2) but blocks Org B (B1)", async () => {
      for (const ctx of [CTX_CLIENT_ADMIN_A, CTX_ANALYST_A]) {
        const a2Overview = await executeGetProjectOverview(mcpDb.runReadOnly, ctx, {
          project_id: PROJECT_A2,
        });
        expect(a2Overview.isError).toBeUndefined();

        const b1Results = await Promise.all([
          executeGetProjectOverview(mcpDb.runReadOnly, ctx, { project_id: PROJECT_B1 }),
          executeGetAuditDiff(mcpDb.runReadOnly, ctx, { project_id: PROJECT_B1 }),
          executeGetGscCannibalization(mcpDb.runReadOnly, ctx, { project_id: PROJECT_B1 }),
          executeGetDecliningPages(mcpDb.runReadOnly, ctx, { project_id: PROJECT_B1 }),
          executeGetCachedKeywordGaps(mcpDb.runReadOnly, ctx, { project_id: PROJECT_B1 }),
        ]);

        for (const res of b1Results) {
          expect(res.isError).toBe(true);
        }
      }

      // agency_analyst sees diagnostic failure message on A1; client_admin does not
      const analystDiff = parseToolJson<{ latestAttempt: { notice?: string } }>(
        await executeGetAuditDiff(mcpDb.runReadOnly, CTX_ANALYST_A, {
          project_id: PROJECT_A1,
        })
      );
      const clientAdminDiff = parseToolJson<{ latestAttempt: { notice?: string } }>(
        await executeGetAuditDiff(mcpDb.runReadOnly, CTX_CLIENT_ADMIN_A, {
          project_id: PROJECT_A1,
        })
      );
      expect(analystDiff.latestAttempt.notice).toContain("exit code 3");
      expect(clientAdminDiff.latestAttempt.notice).not.toContain("SquirrelScan");
    });

    it("allows agency_super_admin read-only visibility across Org A and Org B", async () => {
      const b1Overview = await executeGetProjectOverview(
        mcpDb.runReadOnly,
        CTX_SUPER_ADMIN,
        { project_id: PROJECT_B1 }
      );
      const b1Gaps = await executeGetCachedKeywordGaps(
        mcpDb.runReadOnly,
        CTX_SUPER_ADMIN,
        { project_id: PROJECT_B1 }
      );

      expect(b1Overview.isError).toBeUndefined();
      expect(b1Gaps.isError).toBeUndefined();

      const parsedGaps = parseToolJson<{
        savedContentBriefs: Array<{ targetKeyword: string }>;
      }>(b1Gaps);
      expect(parsedGaps.savedContentBriefs.map((b) => b.targetKeyword)).toEqual([
        "beta brief kw",
      ]);
    });

    it("proves security_invoker = true on SQL views and 0-row isolation on sensitive tables", async () => {
      // Unfiltered queries on views MUST still isolate rows strictly by PostgreSQL RLS
      const viewerViewProjects = await mcpDb.runReadOnly(
        CTX_CLIENT_VIEWER_A1,
        async (client) => {
          const [cannib, decay, integrations, ledger] = await Promise.all([
            client.query<{ project_id: string }>(
              `SELECT DISTINCT project_id FROM v_gsc_keyword_cannibalization
               WHERE project_id = ANY($1::uuid[])`,
              [[PROJECT_A1, PROJECT_A2, PROJECT_B1]]
            ),
            client.query<{ project_id: string }>(
              `SELECT DISTINCT project_id FROM v_gsc_declining_pages
               WHERE project_id = ANY($1::uuid[])`,
              [[PROJECT_A1, PROJECT_A2, PROJECT_B1]]
            ),
            client.query<{ id: string }>(
              `SELECT id FROM project_integrations WHERE organization_id = $1`,
              [ORG_A]
            ),
            client.query<{ id: string }>(
              `SELECT id FROM api_usage_ledger WHERE organization_id = $1`,
              [ORG_A]
            ),
          ]);
          return {
            cannibIds: cannib.rows.map((r) => r.project_id),
            decayIds: decay.rows.map((r) => r.project_id),
            integrationsCount: integrations.rows.length,
            ledgerCount: ledger.rows.length,
          };
        }
      );

      expect(viewerViewProjects.cannibIds).toEqual([PROJECT_A1]);
      expect(viewerViewProjects.decayIds).toEqual([PROJECT_A1]);
      expect(viewerViewProjects.integrationsCount).toBe(0);
      expect(viewerViewProjects.ledgerCount).toBe(0);

      // agency_analyst (Org A) sees A1 and A2 in views, NEVER B1
      const analystViewIds = await mcpDb.runReadOnly(CTX_ANALYST_A, async (client) => {
        const res = await client.query<{ project_id: string }>(
          `SELECT DISTINCT project_id FROM v_gsc_keyword_cannibalization
           WHERE project_id = ANY($1::uuid[])
           ORDER BY project_id ASC`,
          [[PROJECT_A1, PROJECT_A2, PROJECT_B1]]
        );
        return res.rows.map((r) => r.project_id);
      });

      expect(analystViewIds).toEqual([PROJECT_A1, PROJECT_A2]);
    });
  }
);
