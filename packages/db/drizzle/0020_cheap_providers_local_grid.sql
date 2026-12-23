-- 0020: Cheap-first providers (Moz, Google Ads Keyword Planner) + local map-grid scans.

ALTER TABLE api_usage_ledger DROP CONSTRAINT IF EXISTS api_usage_ledger_provider_check;
ALTER TABLE api_usage_ledger
  ADD CONSTRAINT api_usage_ledger_provider_check CHECK (
    provider IN (
      'cache', 'gsc', 'ga4', 'bing', 'openpagerank',
      'pagespeed', 'squirrelscan', 'openserp', 'crawl4ai',
      'google_suggest', 'commoncrawl', 'broken_link_scanner',
      'geo_monitor', 'change_radar', 'cwv_scanner', 'log_analyzer',
      'dataforseo', 'serper', 'gemini', 'claude',
      'moz', 'google_ads'
    )
  );

CREATE TABLE IF NOT EXISTS local_grid_scans (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  keyword          TEXT NOT NULL CHECK (char_length(keyword) BETWEEN 1 AND 200),
  business_name    TEXT NOT NULL,
  business_cid     TEXT,
  center_lat       DOUBLE PRECISION NOT NULL CHECK (center_lat BETWEEN -90 AND 90),
  center_lng       DOUBLE PRECISION NOT NULL CHECK (center_lng BETWEEN -180 AND 180),
  grid_size        SMALLINT NOT NULL CHECK (grid_size IN (3, 5, 7)),
  spacing_km       NUMERIC(5, 2) NOT NULL CHECK (spacing_km > 0 AND spacing_km <= 20),
  points_json      JSONB NOT NULL DEFAULT '[]',
  competitors_json JSONB NOT NULL DEFAULT '[]',
  avg_rank         NUMERIC(4, 1),
  found_points     SMALLINT NOT NULL DEFAULT 0,
  top3_points      SMALLINT NOT NULL DEFAULT 0,
  cost_micro_usd   BIGINT NOT NULL DEFAULT 0,
  created_by       TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_local_grid_scans_project ON local_grid_scans(project_id, created_at DESC);

ALTER TABLE local_grid_scans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS local_grid_scans_select ON local_grid_scans;
CREATE POLICY local_grid_scans_select ON local_grid_scans
  FOR SELECT USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS local_grid_scans_agency_write ON local_grid_scans;
CREATE POLICY local_grid_scans_agency_write ON local_grid_scans
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON local_grid_scans TO seo_app_user;
