-- ============================================================================
-- 0005 — PHASE 2C: OFF-SITE AI VISIBILITY (GEO SOV) & COMPETITOR CHANGE RADAR
-- ============================================================================

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  SELECT conname INTO constraint_name
  FROM pg_constraint
  WHERE conrelid = 'api_usage_ledger'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%provider%';

  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE api_usage_ledger DROP CONSTRAINT %I', constraint_name);
  END IF;
END
$$;

ALTER TABLE api_usage_ledger
  ADD CONSTRAINT api_usage_ledger_provider_check CHECK (
    provider IN (
      'cache', 'gsc', 'ga4', 'bing', 'openpagerank',
      'pagespeed', 'squirrelscan', 'openserp', 'crawl4ai',
      'google_suggest', 'commoncrawl', 'broken_link_scanner',
      'geo_monitor', 'change_radar',
      'dataforseo', 'serper', 'gemini', 'claude'
    )
  );

-- 1. GEO Prompt Monitors (Client Read-Only via app_can_read_project; Agency Write)
CREATE TABLE IF NOT EXISTS geo_prompt_monitors (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  prompt_text         TEXT NOT NULL,
  country             CHAR(2) NOT NULL DEFAULT 'US',
  engines_json        JSONB NOT NULL DEFAULT '["google_aio","gemini"]'::jsonb,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, prompt_text)
);

CREATE INDEX IF NOT EXISTS idx_geo_monitors_project
  ON geo_prompt_monitors(project_id, is_active, created_at DESC);

ALTER TABLE geo_prompt_monitors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS geo_prompt_monitors_select ON geo_prompt_monitors;
CREATE POLICY geo_prompt_monitors_select ON geo_prompt_monitors
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS geo_prompt_monitors_agency_write ON geo_prompt_monitors;
CREATE POLICY geo_prompt_monitors_agency_write ON geo_prompt_monitors
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 2. GEO Prompt Runs (Client Read-Only via app_can_read_project; Agency Write)
CREATE TABLE IF NOT EXISTS geo_prompt_runs (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id           TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id                UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  monitor_id                UUID NOT NULL REFERENCES geo_prompt_monitors(id) ON DELETE CASCADE,
  engine                    TEXT NOT NULL CHECK (engine IN ('google_aio', 'gemini', 'claude', 'perplexity')),
  brand_mentioned           BOOLEAN NOT NULL DEFAULT FALSE,
  citation_urls_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  competitor_mentions_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  sentiment                 TEXT NOT NULL DEFAULT 'neutral' CHECK (sentiment IN ('positive', 'neutral', 'negative')),
  excerpt                   TEXT NOT NULL DEFAULT '',
  estimated_cost_micro_usd  BIGINT NOT NULL DEFAULT 0 CHECK (estimated_cost_micro_usd >= 0),
  checked_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_geo_runs_project_checked
  ON geo_prompt_runs(project_id, checked_at DESC);

ALTER TABLE geo_prompt_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS geo_prompt_runs_select ON geo_prompt_runs;
CREATE POLICY geo_prompt_runs_select ON geo_prompt_runs
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS geo_prompt_runs_agency_write ON geo_prompt_runs;
CREATE POLICY geo_prompt_runs_agency_write ON geo_prompt_runs
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 3. Competitor Page Watches (Strictly Agency Staff Only — Zero Client Visibility)
CREATE TABLE IF NOT EXISTS competitor_page_watches (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  competitor_domain   TEXT NOT NULL,
  watch_url           TEXT NOT NULL,
  label               TEXT NOT NULL DEFAULT '',
  last_content_hash   CHAR(64),
  last_title          TEXT,
  last_word_count     INTEGER,
  last_checked_at     TIMESTAMPTZ,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, watch_url)
);

CREATE INDEX IF NOT EXISTS idx_competitor_watches_project
  ON competitor_page_watches(project_id, is_active, created_at DESC);

ALTER TABLE competitor_page_watches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS competitor_page_watches_agency_only ON competitor_page_watches;
CREATE POLICY competitor_page_watches_agency_only ON competitor_page_watches
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 4. Competitor Page Snapshots (Strictly Agency Staff Only)
CREATE TABLE IF NOT EXISTS competitor_page_snapshots (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  watch_id          UUID NOT NULL REFERENCES competitor_page_watches(id) ON DELETE CASCADE,
  content_hash      CHAR(64) NOT NULL,
  page_title        TEXT,
  h1_text           TEXT,
  word_count        INTEGER NOT NULL DEFAULT 0,
  changed_from_prev BOOLEAN NOT NULL DEFAULT FALSE,
  diff_summary      TEXT NOT NULL DEFAULT '',
  captured_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_competitor_snapshots_watch
  ON competitor_page_snapshots(watch_id, captured_at DESC);

ALTER TABLE competitor_page_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS competitor_page_snapshots_agency_only ON competitor_page_snapshots;
CREATE POLICY competitor_page_snapshots_agency_only ON competitor_page_snapshots
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON geo_prompt_monitors TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON geo_prompt_runs TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON competitor_page_watches TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON competitor_page_snapshots TO seo_app_user;
