-- ============================================================================
-- 0016 — GSC SITE-LEVEL DAILY TOTALS
-- ============================================================================
-- gsc_daily_metrics stores (date, query, page) rows. Google drops anonymised
-- queries from that breakdown, so summing it undercounts real clicks badly
-- (Aurex: 6 vs 98 clicks over 28 days). This table stores the property totals
-- per day (country = '*') and per day + country, exactly as Search Console
-- reports them, for KPIs, trend charts and the traffic-by-country map.
-- ============================================================================

CREATE TABLE IF NOT EXISTS gsc_site_daily (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  metric_date      DATE NOT NULL,
  country          TEXT NOT NULL DEFAULT '*',
  clicks           INTEGER NOT NULL DEFAULT 0,
  impressions      INTEGER NOT NULL DEFAULT 0,
  ctr              DOUBLE PRECISION NOT NULL DEFAULT 0,
  avg_position     DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_gsc_site_daily UNIQUE (project_id, metric_date, country)
);

CREATE INDEX IF NOT EXISTS idx_gsc_site_daily_project_date ON gsc_site_daily(project_id, metric_date DESC);
CREATE INDEX IF NOT EXISTS idx_gsc_site_daily_org_id ON gsc_site_daily(organization_id);

ALTER TABLE gsc_site_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gsc_site_daily_select ON gsc_site_daily;
CREATE POLICY gsc_site_daily_select ON gsc_site_daily
  FOR SELECT USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS gsc_site_daily_agency_write ON gsc_site_daily;
CREATE POLICY gsc_site_daily_agency_write ON gsc_site_daily
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON gsc_site_daily TO seo_app_user;
