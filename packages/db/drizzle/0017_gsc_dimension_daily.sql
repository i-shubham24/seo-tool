-- ============================================================================
-- 0017 — GSC PER-QUERY AND PER-PAGE DAILY TOTALS
-- ============================================================================
-- Summing the (date, query, page) breakdown gives wrong query and page totals:
-- Google drops rows for anonymised queries (pages lose most clicks) and a query
-- shown with two pages counts its impressions twice. These rows come straight
-- from the 'query' and 'page' dimensions, so they match the Search Console
-- Queries and Pages tables exactly.
-- ============================================================================

CREATE TABLE IF NOT EXISTS gsc_dimension_daily (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id  TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  metric_date      DATE NOT NULL,
  dimension        TEXT NOT NULL CHECK (dimension IN ('query', 'page')),
  dimension_value  TEXT NOT NULL,
  clicks           INTEGER NOT NULL DEFAULT 0,
  impressions      INTEGER NOT NULL DEFAULT 0,
  ctr              DOUBLE PRECISION NOT NULL DEFAULT 0,
  avg_position     DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_gsc_dimension_daily UNIQUE (project_id, dimension, metric_date, dimension_value)
);

CREATE INDEX IF NOT EXISTS idx_gsc_dimension_daily_lookup ON gsc_dimension_daily(project_id, dimension, metric_date DESC);
CREATE INDEX IF NOT EXISTS idx_gsc_dimension_daily_org_id ON gsc_dimension_daily(organization_id);

ALTER TABLE gsc_dimension_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gsc_dimension_daily_select ON gsc_dimension_daily;
CREATE POLICY gsc_dimension_daily_select ON gsc_dimension_daily
  FOR SELECT USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS gsc_dimension_daily_agency_write ON gsc_dimension_daily;
CREATE POLICY gsc_dimension_daily_agency_write ON gsc_dimension_daily
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON gsc_dimension_daily TO seo_app_user;
