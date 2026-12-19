-- ============================================================================
-- 0006 — PHASE 2D: BULK TEMPLATE CWV SNAPSHOTS & SEARCH/AI BOT LOG ANALYSES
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
      'geo_monitor', 'change_radar', 'cwv_scanner', 'log_analyzer',
      'dataforseo', 'serper', 'gemini', 'claude'
    )
  );

CREATE TABLE IF NOT EXISTS bulk_cwv_snapshots (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id   TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id        UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  url               TEXT NOT NULL,
  template_group    TEXT NOT NULL DEFAULT '/',
  strategy          TEXT NOT NULL DEFAULT 'mobile' CHECK (strategy IN ('mobile', 'desktop')),
  performance_score SMALLINT CHECK (performance_score IS NULL OR performance_score BETWEEN 0 AND 100),
  lcp_ms            INTEGER,
  inp_ms            INTEGER,
  cls               DOUBLE PRECISION,
  ttfb_ms           INTEGER,
  source            TEXT NOT NULL DEFAULT 'pagespeed',
  checked_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bulk_cwv_project_checked
  ON bulk_cwv_snapshots(project_id, checked_at DESC);

ALTER TABLE bulk_cwv_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bulk_cwv_snapshots_select ON bulk_cwv_snapshots;
CREATE POLICY bulk_cwv_snapshots_select ON bulk_cwv_snapshots
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS bulk_cwv_snapshots_agency_write ON bulk_cwv_snapshots;
CREATE POLICY bulk_cwv_snapshots_agency_write ON bulk_cwv_snapshots
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

CREATE TABLE IF NOT EXISTS bot_log_analyses (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id            UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  log_format            TEXT NOT NULL DEFAULT 'combined',
  total_lines           INTEGER NOT NULL DEFAULT 0,
  bot_requests_count    INTEGER NOT NULL DEFAULT 0,
  search_bot_hits_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  ai_bot_hits_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
  status_breakdown_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  wasted_crawl_pct      NUMERIC(5,2) NOT NULL DEFAULT 0,
  top_wasted_paths_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  top_crawled_paths_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  analyzed_by_user_id   TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  analyzed_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bot_log_project_analyzed
  ON bot_log_analyses(project_id, analyzed_at DESC);

ALTER TABLE bot_log_analyses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bot_log_analyses_select ON bot_log_analyses;
CREATE POLICY bot_log_analyses_select ON bot_log_analyses
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS bot_log_analyses_agency_write ON bot_log_analyses;
CREATE POLICY bot_log_analyses_agency_write ON bot_log_analyses
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON bulk_cwv_snapshots TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON bot_log_analyses TO seo_app_user;
