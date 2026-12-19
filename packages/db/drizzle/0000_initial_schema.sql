-- ============================================================================
-- 03 — POSTGRESQL 16 DATABASE SCHEMA, RLS POLICIES & INTELLIGENCE VIEWS
-- Project: Self-Hosted Multi-Tenant SEO & GEO Agency Platform
-- Compatibility: PostgreSQL 16+, Drizzle ORM, Better Auth (Core + Organization)
--
-- EXECUTION NOTES FOR ANTIGRAVITY:
--   1. Run migrations using DATABASE_MIGRATION_URL (role: seo_migrator, schema owner).
--   2. Connect /apps/web strictly using DATABASE_URL (role: seo_app_user, NOBYPASSRLS).
--   3. Map Drizzle camelCase schema properties to these exact snake_case SQL columns.
--   4. Every authenticated web query MUST run inside withTenantContext() setting:
--        SELECT set_config('app.current_org_id',  $orgId,  true);
--        SELECT set_config('app.current_user_id', $userId, true);
--        SELECT set_config('app.current_role',    $role,   true);
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. RUNTIME APPLICATION ROLE (Restricted, Non-Owner, NOBYPASSRLS)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seo_app_user') THEN
    CREATE ROLE seo_app_user LOGIN PASSWORD 'changeme_in_env'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

-- ----------------------------------------------------------------------------
-- 1. SESSION CONTEXT HELPERS (Transaction-Local via SET LOCAL / set_config)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_current_org_id()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_org_id', true), '');
$$;

CREATE OR REPLACE FUNCTION app_current_user_id()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '');
$$;

CREATE OR REPLACE FUNCTION app_current_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_role', true), '');
$$;

CREATE OR REPLACE FUNCTION app_is_agency_super_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
AS $$
  SELECT app_current_role() = 'agency_super_admin';
$$;

CREATE OR REPLACE FUNCTION app_is_agency_staff()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
AS $$
  SELECT app_current_role() IN ('agency_super_admin', 'agency_analyst');
$$;

-- ============================================================================
-- ZONE 0: BETTER AUTH CORE + ORGANIZATION PLUGIN TABLES
-- (Managed exclusively via Better Auth server APIs; no tenant RLS applied so
--  pre-session login, invite acceptance, and org resolution work cleanly.)
-- ============================================================================

CREATE TABLE IF NOT EXISTS "user" (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  email           TEXT NOT NULL UNIQUE,
  email_verified  BOOLEAN NOT NULL DEFAULT FALSE,
  image           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organization (
  id                        TEXT PRIMARY KEY,
  name                      TEXT NOT NULL,
  slug                      TEXT NOT NULL UNIQUE,
  logo                      TEXT,
  metadata                  TEXT,
  -- Extended agency & white-label fields (register in Better Auth additionalFields)
  white_label_logo_url      TEXT,
  primary_color             TEXT NOT NULL DEFAULT '#18181b',
  monthly_api_budget_cents  INTEGER NOT NULL DEFAULT 500 CHECK (monthly_api_budget_cents >= 0),
  is_archived               BOOLEAN NOT NULL DEFAULT FALSE,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS session (
  id                      TEXT PRIMARY KEY,
  user_id                 TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  token                   TEXT NOT NULL UNIQUE,
  expires_at              TIMESTAMPTZ NOT NULL,
  ip_address              TEXT,
  user_agent              TEXT,
  active_organization_id  TEXT REFERENCES organization(id) ON DELETE SET NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_session_user_id ON session(user_id);
CREATE INDEX IF NOT EXISTS idx_session_active_org ON session(active_organization_id);

CREATE TABLE IF NOT EXISTS account (
  id                        TEXT PRIMARY KEY,
  user_id                   TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  account_id                TEXT NOT NULL,
  provider_id               TEXT NOT NULL,
  access_token              TEXT,
  refresh_token             TEXT,
  access_token_expires_at   TIMESTAMPTZ,
  refresh_token_expires_at  TIMESTAMPTZ,
  scope                     TEXT,
  id_token                  TEXT,
  password                  TEXT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_account_provider_account UNIQUE (provider_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_account_user_id ON account(user_id);

CREATE TABLE IF NOT EXISTS verification (
  id          TEXT PRIMARY KEY,
  identifier  TEXT NOT NULL,
  value       TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verification_identifier ON verification(identifier);

CREATE TABLE IF NOT EXISTS member (
  id               TEXT PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  user_id          TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  role             TEXT NOT NULL CHECK (
                     role IN (
                       'agency_super_admin',
                       'agency_analyst',
                       'client_admin',
                       'client_viewer'
                     )
                   ),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_member_org_user UNIQUE (organization_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_member_user_id ON member(user_id);
CREATE INDEX IF NOT EXISTS idx_member_org_id ON member(organization_id);

CREATE TABLE IF NOT EXISTS invitation (
  id               TEXT PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  email            TEXT NOT NULL,
  role             TEXT NOT NULL CHECK (
                     role IN (
                       'agency_super_admin',
                       'agency_analyst',
                       'client_admin',
                       'client_viewer'
                     )
                   ),
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (
                     status IN ('pending', 'accepted', 'rejected', 'canceled')
                   ),
  expires_at       TIMESTAMPTZ NOT NULL,
  inviter_id       TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invitation_org_email ON invitation(organization_id, email);

-- ============================================================================
-- ZONE A: TENANT-SCOPED SEO & REPORTING TABLES (Protected by Postgres RLS)
-- Every table stores organization_id directly for fast, index-backed RLS.
-- ============================================================================

-- 1. Website Projects
CREATE TABLE IF NOT EXISTS projects (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  name               TEXT NOT NULL,
  domain             TEXT NOT NULL,              -- Display URL / host (e.g. https://example.com)
  normalized_domain  TEXT NOT NULL,              -- Lowercase root host without scheme/www (e.g. example.com)
  gsc_property_uri   TEXT,                       -- e.g. sc-domain:example.com or https://example.com/
  ga4_property_id    TEXT,                       -- e.g. properties/123456789
  bing_site_url      TEXT,
  target_country     CHAR(2) NOT NULL DEFAULT 'US',
  target_language    TEXT NOT NULL DEFAULT 'en',
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_projects_org_domain UNIQUE (organization_id, normalized_domain)
);

CREATE INDEX IF NOT EXISTS idx_projects_org_id ON projects(organization_id);

-- 2. Granular Project Access (Scopes client_viewer to specific project(s))
CREATE TABLE IF NOT EXISTS project_member_access (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id          TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_project_member_access UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_pma_user_project ON project_member_access(user_id, project_id);
CREATE INDEX IF NOT EXISTS idx_pma_org_id ON project_member_access(organization_id);

-- Helper: Determines whether the current session may read a specific project
CREATE OR REPLACE FUNCTION app_can_read_project(target_org_id TEXT, target_project_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
AS $$
  SELECT CASE
    WHEN app_is_agency_super_admin() THEN TRUE
    WHEN target_org_id IS DISTINCT FROM app_current_org_id() THEN FALSE
    WHEN app_current_role() IN ('agency_analyst', 'client_admin') THEN TRUE
    WHEN app_current_role() = 'client_viewer' THEN EXISTS (
      SELECT 1
      FROM project_member_access pma
      WHERE pma.project_id = target_project_id
        AND pma.organization_id = target_org_id
        AND pma.user_id = app_current_user_id()
    )
    ELSE FALSE
  END;
$$;

-- 3. Encrypted OAuth Integrations (Agency-Only RLS; Client Roles Blocked)
CREATE TABLE IF NOT EXISTS project_integrations (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id               UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  provider                 TEXT NOT NULL CHECK (
                             provider IN ('google_gsc', 'google_ga4', 'bing_webmaster')
                           ),
  -- AES-256-GCM encrypted refresh/API credential material
  encrypted_refresh_token  TEXT NOT NULL,
  encryption_iv            TEXT NOT NULL,
  encryption_auth_tag      TEXT NOT NULL,
  scopes                   TEXT,
  connected_by_user_id     TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  status                   TEXT NOT NULL DEFAULT 'connected' CHECK (
                             status IN ('connected', 'expired', 'error', 'revoked')
                           ),
  last_synced_at           TIMESTAMPTZ,
  last_error               TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_project_integrations UNIQUE (project_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_project_integrations_org ON project_integrations(organization_id);

-- 4. Tracked Competitors (Up to 5 active competitors per project in V1)
CREATE TABLE IF NOT EXISTS project_competitors (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id         UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  competitor_domain  TEXT NOT NULL,
  normalized_domain  TEXT NOT NULL,
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_project_competitors UNIQUE (project_id, normalized_domain)
);

CREATE INDEX IF NOT EXISTS idx_project_competitors_project ON project_competitors(project_id);

-- 5. Tracked Keywords (Cost-Controlled Depth & Frequency)
CREATE TABLE IF NOT EXISTS tracked_keywords (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  keyword             TEXT NOT NULL,
  normalized_keyword  TEXT NOT NULL,
  country             CHAR(2) NOT NULL DEFAULT 'US',
  language            TEXT NOT NULL DEFAULT 'en',
  device              TEXT NOT NULL DEFAULT 'desktop' CHECK (device IN ('desktop', 'mobile')),
  track_frequency     TEXT NOT NULL DEFAULT 'weekly' CHECK (
                        track_frequency IN ('weekly', 'biweekly', 'monthly')
                      ),
  -- Default depth 20 (Top 2 pages) to slash SERP API spend; 100 allowed for onboarding
  max_depth           SMALLINT NOT NULL DEFAULT 20 CHECK (max_depth IN (10, 20, 50, 100)),
  is_priority         BOOLEAN NOT NULL DEFAULT FALSE,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  last_checked_at     TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_tracked_keywords UNIQUE (project_id, normalized_keyword, country, device)
);

CREATE INDEX IF NOT EXISTS idx_tracked_keywords_org_project ON tracked_keywords(organization_id, project_id);
CREATE INDEX IF NOT EXISTS idx_tracked_keywords_schedule ON tracked_keywords(is_active, track_frequency, last_checked_at);

-- 6. Keyword Rank History (Multi-Source: Free GSC + OpenSERP + Paid Fallbacks)
CREATE TABLE IF NOT EXISTS rank_history (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tracked_keyword_id  UUID NOT NULL REFERENCES tracked_keywords(id) ON DELETE CASCADE,
  checked_date        DATE NOT NULL,
  position            SMALLINT CHECK (position IS NULL OR position >= 1),
  ranking_url         TEXT,
  serp_features_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  source              TEXT NOT NULL CHECK (
                        source IN ('gsc', 'openserp', 'dataforseo', 'serper')
                      ),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_rank_history_day_source UNIQUE (tracked_keyword_id, checked_date, source)
);

CREATE INDEX IF NOT EXISTS idx_rank_history_project_date ON rank_history(project_id, checked_date DESC);
CREATE INDEX IF NOT EXISTS idx_rank_history_kw_date ON rank_history(tracked_keyword_id, checked_date DESC);

-- 7. Technical & GEO Audit Runs (SquirrelScan + PageSpeed Insights CWV)
CREATE TABLE IF NOT EXISTS audit_runs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id            UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  engine                TEXT NOT NULL DEFAULT 'squirrelscan',
  status                TEXT NOT NULL DEFAULT 'queued' CHECK (
                          status IN ('queued', 'running', 'completed', 'failed')
                        ),
  started_at            TIMESTAMPTZ,
  completed_at          TIMESTAMPTZ,
  pages_crawled         INTEGER NOT NULL DEFAULT 0,
  health_score          SMALLINT CHECK (health_score BETWEEN 0 AND 100),
  geo_score             SMALLINT CHECK (geo_score BETWEEN 0 AND 100),
  critical_count        INTEGER NOT NULL DEFAULT 0,
  warning_count         INTEGER NOT NULL DEFAULT 0,
  info_count            INTEGER NOT NULL DEFAULT 0,
  new_issues_count      INTEGER NOT NULL DEFAULT 0,
  fixed_issues_count    INTEGER NOT NULL DEFAULT 0,
  orphan_pages_count    INTEGER NOT NULL DEFAULT 0,
  has_llms_txt          BOOLEAN,
  cwv_snapshot_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
  category_scores_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  raw_summary_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message         TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_runs_project_created ON audit_runs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_runs_org ON audit_runs(organization_id);

-- 8. Individual Audit Issues (Supports Regression Diffing Across Crawls)
CREATE TABLE IF NOT EXISTS audit_issues (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  audit_run_id      UUID NOT NULL REFERENCES audit_runs(id) ON DELETE CASCADE,
  rule_id           TEXT NOT NULL,
  category          TEXT NOT NULL,               -- e.g. technical, schema, security, geo, performance
  severity          TEXT NOT NULL CHECK (severity IN ('critical', 'warning', 'info')),
  url               TEXT NOT NULL,
  title             TEXT NOT NULL,
  description       TEXT,
  recommendation    TEXT,
  -- Deterministic hash of (rule_id + normalized url) for crawl-to-crawl diffing
  fingerprint_hash  CHAR(64) NOT NULL,
  diff_status       TEXT NOT NULL DEFAULT 'new' CHECK (
                      diff_status IN ('new', 'persisting', 'fixed')
                    ),
  metadata_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_issues_run_sev ON audit_issues(audit_run_id, severity);
CREATE INDEX IF NOT EXISTS idx_audit_issues_fingerprint ON audit_issues(project_id, fingerprint_hash);

-- 9. Google Search Console Daily Metrics (High-Volume Time Series)
CREATE TABLE IF NOT EXISTS gsc_daily_metrics (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  metric_date      DATE NOT NULL,
  query            TEXT NOT NULL,
  page             TEXT NOT NULL,
  clicks           INTEGER NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  impressions      INTEGER NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  ctr              DOUBLE PRECISION NOT NULL DEFAULT 0,
  avg_position     DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_gsc_daily_row UNIQUE (project_id, metric_date, query, page)
);

-- Composite indexes tuned for cannibalization & 28-day decay SQL views
CREATE INDEX IF NOT EXISTS idx_gsc_project_date_query ON gsc_daily_metrics(project_id, metric_date DESC, query);
CREATE INDEX IF NOT EXISTS idx_gsc_project_date_page  ON gsc_daily_metrics(project_id, metric_date DESC, page);
CREATE INDEX IF NOT EXISTS idx_gsc_org_id             ON gsc_daily_metrics(organization_id);

-- 10. GA4 Daily Organic Traffic & Conversions
CREATE TABLE IF NOT EXISTS ga4_daily_metrics (
  id                      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id         TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id              UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  metric_date             DATE NOT NULL,
  organic_sessions        INTEGER NOT NULL DEFAULT 0,
  engaged_sessions        INTEGER NOT NULL DEFAULT 0,
  conversions             INTEGER NOT NULL DEFAULT 0,
  avg_engagement_seconds  DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_ga4_daily_row UNIQUE (project_id, metric_date)
);

CREATE INDEX IF NOT EXISTS idx_ga4_project_date ON ga4_daily_metrics(project_id, metric_date DESC);

-- 11. Bing Webmaster Free Backlink Snapshots
CREATE TABLE IF NOT EXISTS bing_backlink_snapshots (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id               UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  snapshot_date            DATE NOT NULL,
  referring_domains_count  INTEGER NOT NULL DEFAULT 0,
  total_links_count        INTEGER NOT NULL DEFAULT 0,
  top_referrers_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_bing_backlinks_day UNIQUE (project_id, snapshot_date)
);

CREATE INDEX IF NOT EXISTS idx_bing_backlinks_project ON bing_backlink_snapshots(project_id, snapshot_date DESC);

-- 12. AI Content Briefs & Competitor Teardowns (Crawl4AI + OpenSERP + Gemini/Claude)
CREATE TABLE IF NOT EXISTS content_briefs (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id             UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_keyword         TEXT NOT NULL,
  country                CHAR(2) NOT NULL DEFAULT 'US',
  language               TEXT NOT NULL DEFAULT 'en',
  serp_urls_json         JSONB NOT NULL DEFAULT '[]'::jsonb,
  core_eeat_score        SMALLINT CHECK (core_eeat_score BETWEEN 0 AND 100),
  brief_markdown         TEXT NOT NULL,
  structured_brief_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_used             TEXT NOT NULL,
  created_by_user_id     TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_briefs_project ON content_briefs(project_id, created_at DESC);

-- 13. Monthly Client Progress Reports (Draft -> Published Approval Gate)
CREATE TABLE IF NOT EXISTS client_reports (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id             UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title                  TEXT NOT NULL,
  period_start           DATE NOT NULL,
  period_end             DATE NOT NULL,
  ai_executive_summary   TEXT NOT NULL,
  metrics_snapshot_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  pdf_storage_path       TEXT,
  published_to_client    BOOLEAN NOT NULL DEFAULT FALSE,
  published_at           TIMESTAMPTZ,
  created_by_user_id     TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_reports_project ON client_reports(project_id, period_end DESC);
CREATE INDEX IF NOT EXISTS idx_client_reports_published ON client_reports(project_id, published_to_client);

-- 14. Immutable API & LLM Micro-Cost Ledger (Agency-Only RLS)
-- Cost stored in micro-USD (1 USD = 1,000,000 micro-USD; 1 cent = 10,000 micro-USD)
CREATE TABLE IF NOT EXISTS api_usage_ledger (
  id                       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id          TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id               UUID REFERENCES projects(id) ON DELETE SET NULL,
  user_id                  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  provider                 TEXT NOT NULL CHECK (
                             provider IN (
                               'cache', 'gsc', 'ga4', 'bing', 'openpagerank',
                               'pagespeed', 'squirrelscan', 'openserp', 'crawl4ai',
                               'dataforseo', 'serper', 'gemini', 'claude'
                             )
                           ),
  endpoint                 TEXT NOT NULL,
  queue_mode               TEXT NOT NULL CHECK (
                             queue_mode IN ('cache', 'local', 'standard', 'live', 'llm')
                           ),
  prompt_tokens            INTEGER NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
  completion_tokens        INTEGER NOT NULL DEFAULT 0 CHECK (completion_tokens >= 0),
  estimated_cost_micro_usd BIGINT NOT NULL DEFAULT 0 CHECK (estimated_cost_micro_usd >= 0),
  cache_hit                BOOLEAN NOT NULL DEFAULT FALSE,
  metadata_json            JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_ledger_org_month ON api_usage_ledger(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_ledger_provider ON api_usage_ledger(provider, created_at DESC);

-- ============================================================================
-- ZONE B: GLOBAL CROSS-TENANT API CACHES (NO TENANT RLS — SHARED COST SAVER)
-- Never store client-private metadata in Zone B tables.
-- ============================================================================

-- 1. Global Keyword Metrics Cache (30-Day Default TTL)
CREATE TABLE IF NOT EXISTS global_keyword_cache (
  -- sha256(lower(trim(keyword)) || ':' || upper(country) || ':' || lower(language))
  keyword_hash         CHAR(64) PRIMARY KEY,
  keyword              TEXT NOT NULL,
  country              CHAR(2) NOT NULL,
  language             TEXT NOT NULL,
  search_volume        INTEGER,
  cpc_micro_usd        BIGINT,
  keyword_difficulty   SMALLINT CHECK (keyword_difficulty IS NULL OR keyword_difficulty BETWEEN 0 AND 100),
  search_intent        TEXT,
  monthly_trend_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_payload_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
  provider             TEXT NOT NULL,
  fetched_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at           TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);

CREATE INDEX IF NOT EXISTS idx_global_kw_expires ON global_keyword_cache(expires_at);

-- 2. Global Domain Authority & Competitor Overview Cache (14–30 Day TTL)
CREATE TABLE IF NOT EXISTS global_domain_cache (
  -- sha256(lower(normalized_domain) || ':' || upper(country))
  domain_hash              CHAR(64) PRIMARY KEY,
  normalized_domain        TEXT NOT NULL,
  country                  CHAR(2) NOT NULL DEFAULT 'US',
  open_page_rank           NUMERIC(4,2),            -- 0.00 to 10.00 from OpenPageRank API
  opr_rank_integer         BIGINT,
  opr_history_json         JSONB NOT NULL DEFAULT '[]'::jsonb,
  organic_traffic_est      INTEGER,
  referring_domains_count  INTEGER,
  top_keywords_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_payload_json         JSONB NOT NULL DEFAULT '{}'::jsonb,
  provider                 TEXT NOT NULL,
  fetched_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at               TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);

CREATE INDEX IF NOT EXISTS idx_global_domain_lookup ON global_domain_cache(normalized_domain, country);
CREATE INDEX IF NOT EXISTS idx_global_domain_expires ON global_domain_cache(expires_at);

-- 3. Global SERP Snapshot Cache (7-Day Default TTL)
CREATE TABLE IF NOT EXISTS global_serp_cache (
  -- sha256(lower(trim(query)) || ':' || upper(country) || ':' || lower(language) || ':' || device || ':' || depth)
  serp_hash             CHAR(64) PRIMARY KEY,
  query                 TEXT NOT NULL,
  country               CHAR(2) NOT NULL,
  language              TEXT NOT NULL DEFAULT 'en',
  device                TEXT NOT NULL CHECK (device IN ('desktop', 'mobile')),
  depth                 SMALLINT NOT NULL,
  organic_results_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  serp_features_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
  provider              TEXT NOT NULL,
  fetched_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at            TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days')
);

CREATE INDEX IF NOT EXISTS idx_global_serp_expires ON global_serp_cache(expires_at);

-- 4. Global Scraped Competitor Page Cache (Crawl4AI / OpenSERP — 14-Day TTL)
CREATE TABLE IF NOT EXISTS global_page_scrape_cache (
  -- sha256(canonical_url)
  url_hash          CHAR(64) PRIMARY KEY,
  url               TEXT NOT NULL,
  title             TEXT,
  meta_description  TEXT,
  h1_tags_json      JSONB NOT NULL DEFAULT '[]'::jsonb,
  headings_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  schema_types_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  word_count        INTEGER NOT NULL DEFAULT 0,
  clean_markdown    TEXT NOT NULL,
  scraper_provider  TEXT NOT NULL DEFAULT 'crawl4ai',
  fetched_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at        TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days')
);

CREATE INDEX IF NOT EXISTS idx_global_scrape_expires ON global_page_scrape_cache(expires_at);

-- ============================================================================
-- ZERO-COST POSTGRESQL INTELLIGENCE VIEWS
-- CRITICAL: security_invoker = true ensures views strictly enforce caller RLS!
-- ============================================================================

-- View 1: Keyword Cannibalization Detector (Trailing 30 Days, GSC 3-Day Lag Offset)
-- Flags queries where 2+ distinct URLs each hold >= 10% of impressions (min 50 total).
CREATE OR REPLACE VIEW v_gsc_keyword_cannibalization
WITH (security_invoker = true) AS
WITH page_query_30d AS (
  SELECT
    organization_id,
    project_id,
    query,
    page,
    SUM(clicks)::INTEGER AS page_clicks,
    SUM(impressions)::INTEGER AS page_impressions,
    ROUND(
      (SUM(avg_position * impressions) / NULLIF(SUM(impressions), 0))::NUMERIC,
      2
    ) AS weighted_avg_position
  FROM gsc_daily_metrics
  WHERE metric_date BETWEEN (CURRENT_DATE - 33) AND (CURRENT_DATE - 3)
  GROUP BY organization_id, project_id, query, page
),
with_totals AS (
  SELECT
    *,
    SUM(page_impressions) OVER (PARTITION BY organization_id, project_id, query) AS total_query_impressions,
    SUM(page_clicks) OVER (PARTITION BY organization_id, project_id, query) AS total_query_clicks
  FROM page_query_30d
),
significant_competitors AS (
  SELECT
    *,
    ROUND((page_impressions::NUMERIC / NULLIF(total_query_impressions, 0)) * 100, 1) AS impression_share_pct
  FROM with_totals
  WHERE total_query_impressions >= 50
    AND (page_impressions::NUMERIC / NULLIF(total_query_impressions, 0)) >= 0.10
)
SELECT
  organization_id,
  project_id,
  query,
  COUNT(*)::INTEGER AS competing_url_count,
  MAX(total_query_impressions)::INTEGER AS total_impressions,
  MAX(total_query_clicks)::INTEGER AS total_clicks,
  JSONB_AGG(
    JSONB_BUILD_OBJECT(
      'page', page,
      'clicks', page_clicks,
      'impressions', page_impressions,
      'impression_share_pct', impression_share_pct,
      'avg_position', weighted_avg_position
    )
    ORDER BY page_impressions DESC
  ) AS competing_pages_json
FROM significant_competitors
GROUP BY organization_id, project_id, query
HAVING COUNT(*) >= 2;

-- View 2: Content Decay / Declining Pages Alert (Recent 28d vs Prior 28d, 3-Day Lag Offset)
CREATE OR REPLACE VIEW v_gsc_declining_pages
WITH (security_invoker = true) AS
WITH windowed AS (
  SELECT
    organization_id,
    project_id,
    page,
    SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
             THEN clicks ELSE 0 END)::INTEGER AS recent_clicks,
    SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
             THEN clicks ELSE 0 END)::INTEGER AS prev_clicks,
    SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
             THEN impressions ELSE 0 END)::INTEGER AS recent_impressions,
    SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
             THEN impressions ELSE 0 END)::INTEGER AS prev_impressions,
    SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
             THEN avg_position * impressions ELSE 0 END)
      / NULLIF(SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 30) AND (CURRENT_DATE - 3)
                        THEN impressions ELSE 0 END), 0) AS recent_avg_position,
    SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
             THEN avg_position * impressions ELSE 0 END)
      / NULLIF(SUM(CASE WHEN metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 31)
                        THEN impressions ELSE 0 END), 0) AS prev_avg_position
  FROM gsc_daily_metrics
  WHERE metric_date BETWEEN (CURRENT_DATE - 58) AND (CURRENT_DATE - 3)
  GROUP BY organization_id, project_id, page
)
SELECT
  organization_id,
  project_id,
  page,
  recent_clicks,
  prev_clicks,
  (recent_clicks - prev_clicks) AS click_delta,
  ROUND(
    ((recent_clicks - prev_clicks)::NUMERIC / NULLIF(prev_clicks, 0)) * 100,
    1
  ) AS click_change_pct,
  recent_impressions,
  prev_impressions,
  ROUND(recent_avg_position::NUMERIC, 2) AS recent_avg_position,
  ROUND(prev_avg_position::NUMERIC, 2) AS prev_avg_position,
  -- Positive position_delta means rank worsened (e.g., 4.0 -> 8.5 = +4.5 drop)
  ROUND((recent_avg_position - prev_avg_position)::NUMERIC, 2) AS position_delta
FROM windowed
WHERE (prev_clicks >= 20 OR prev_impressions >= 200)
  AND (
    ((recent_clicks - prev_clicks)::NUMERIC / NULLIF(prev_clicks, 0)) <= -0.15
    OR (recent_avg_position - prev_avg_position) >= 2.0
  );

-- View 3: Monthly Organization API Spend vs. Budget Cap (Current UTC Month)
CREATE OR REPLACE VIEW v_org_monthly_api_spend
WITH (security_invoker = true) AS
SELECT
  o.id AS organization_id,
  o.name AS organization_name,
  (o.monthly_api_budget_cents::BIGINT * 10000) AS budget_micro_usd,
  COALESCE(SUM(l.estimated_cost_micro_usd), 0)::BIGINT AS spent_micro_usd,
  GREATEST(
    (o.monthly_api_budget_cents::BIGINT * 10000) - COALESCE(SUM(l.estimated_cost_micro_usd), 0),
    0
  )::BIGINT AS remaining_micro_usd,
  COUNT(*) FILTER (WHERE l.cache_hit = TRUE)::INTEGER AS cache_hits_count,
  COUNT(*) FILTER (WHERE l.cache_hit = FALSE AND l.estimated_cost_micro_usd > 0)::INTEGER AS paid_calls_count,
  ROUND(
    (
      COALESCE(SUM(l.estimated_cost_micro_usd), 0)::NUMERIC
      / NULLIF(o.monthly_api_budget_cents::NUMERIC * 10000, 0)
    ) * 100,
    2
  ) AS budget_utilization_pct
FROM organization o
LEFT JOIN api_usage_ledger l
  ON l.organization_id = o.id
 AND l.created_at >= date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
WHERE app_is_agency_super_admin()
   OR (app_current_role() = 'agency_analyst' AND o.id = app_current_org_id())
GROUP BY o.id, o.name, o.monthly_api_budget_cents;

-- ============================================================================
-- ROW-LEVEL SECURITY (RLS) POLICIES FOR ZONE A TABLES
-- Note: RLS is intentionally ENABLED (not FORCED) so table owner seo_migrator
-- can run migrations/cron syncs, while seo_app_user (NOBYPASSRLS) is strictly
-- constrained on every query.
-- ============================================================================

ALTER TABLE projects                ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_member_access   ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_integrations    ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_competitors     ENABLE ROW LEVEL SECURITY;
ALTER TABLE tracked_keywords        ENABLE ROW LEVEL SECURITY;
ALTER TABLE rank_history            ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_runs              ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_issues            ENABLE ROW LEVEL SECURITY;
ALTER TABLE gsc_daily_metrics       ENABLE ROW LEVEL SECURITY;
ALTER TABLE ga4_daily_metrics       ENABLE ROW LEVEL SECURITY;
ALTER TABLE bing_backlink_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_briefs          ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_reports          ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_usage_ledger        ENABLE ROW LEVEL SECURITY;

-- 1. projects
CREATE POLICY projects_select ON projects FOR SELECT
  USING (app_can_read_project(organization_id, id));

CREATE POLICY projects_agency_write ON projects FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 2. project_member_access (Non-recursive policy to prevent circular evaluation)
CREATE POLICY pma_select ON project_member_access FOR SELECT
  USING (
    app_is_agency_super_admin()
    OR (
      organization_id = app_current_org_id()
      AND (
        app_current_role() IN ('agency_analyst', 'client_admin')
        OR (app_current_role() = 'client_viewer' AND user_id = app_current_user_id())
      )
    )
  );

CREATE POLICY pma_write ON project_member_access FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (
      organization_id = app_current_org_id()
      AND app_current_role() IN ('agency_analyst', 'client_admin')
    )
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (
      organization_id = app_current_org_id()
      AND app_current_role() IN ('agency_analyst', 'client_admin')
    )
  );

-- 3. project_integrations (STRICTLY AGENCY STAFF ONLY — Client roles see 0 rows)
CREATE POLICY integrations_agency_only ON project_integrations FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 4. api_usage_ledger (STRICTLY AGENCY STAFF ONLY — Client roles see 0 rows)
CREATE POLICY usage_ledger_agency_only ON api_usage_ledger FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 5. client_reports (Clients see ONLY published_to_client = TRUE)
CREATE POLICY client_reports_select ON client_reports FOR SELECT
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
    OR (
      app_current_role() IN ('client_admin', 'client_viewer')
      AND published_to_client = TRUE
      AND app_can_read_project(organization_id, project_id)
    )
  );

CREATE POLICY client_reports_agency_write ON client_reports FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 6. Standard Project-Scoped Read/Write Tables
-- (Clients: Read-Only via app_can_read_project; Agency: Full Write within scope)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'project_competitors',
    'tracked_keywords',
    'rank_history',
    'audit_runs',
    'audit_issues',
    'gsc_daily_metrics',
    'ga4_daily_metrics',
    'bing_backlink_snapshots',
    'content_briefs'
  ]
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT USING (app_can_read_project(organization_id, project_id));',
      tbl || '_select', tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL
         USING (
           app_is_agency_super_admin()
           OR (app_current_role() = ''agency_analyst'' AND organization_id = app_current_org_id())
         )
         WITH CHECK (
           app_is_agency_super_admin()
           OR (app_current_role() = ''agency_analyst'' AND organization_id = app_current_org_id())
         );',
      tbl || '_agency_write', tbl
    );
  END LOOP;
END
$$;

-- ============================================================================
-- GRANTS FOR RESTRICTED RUNTIME ROLE (seo_app_user)
-- ============================================================================
GRANT USAGE ON SCHEMA public TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO seo_app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO seo_app_user;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO seo_app_user;

-- Ensure future tables/sequences created by seo_migrator remain accessible to seo_app_user
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO seo_app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO seo_app_user;
