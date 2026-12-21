-- ============================================================================
-- 0011 — M7 PRO ANALYTICS: REVENUE ATTRIBUTION, SERP FEATURES & ANOMALY RADAR
-- ============================================================================

-- 1. Conversion value & currency on projects for revenue attribution
ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS avg_conversion_value_cents INTEGER NOT NULL DEFAULT 0
    CHECK (avg_conversion_value_cents >= 0),
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD';

-- 2. SERP Feature & AI Overview Ownership Snapshots
CREATE TABLE IF NOT EXISTS serp_feature_snapshots (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id               UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  keyword_id               UUID REFERENCES tracked_keywords(id) ON DELETE SET NULL,
  query                    TEXT NOT NULL,
  country                  CHAR(2) NOT NULL DEFAULT 'US',
  has_featured_snippet     BOOLEAN NOT NULL DEFAULT FALSE,
  has_paa                  BOOLEAN NOT NULL DEFAULT FALSE,
  has_local_pack           BOOLEAN NOT NULL DEFAULT FALSE,
  has_ai_overview          BOOLEAN NOT NULL DEFAULT FALSE,
  client_owns_snippet      BOOLEAN NOT NULL DEFAULT FALSE,
  competitor_owner_domain  TEXT,
  paa_questions_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
  captured_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_serp_features_project_captured
  ON serp_feature_snapshots(project_id, captured_at DESC);

ALTER TABLE serp_feature_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE serp_feature_snapshots FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS serp_feature_snapshots_select ON serp_feature_snapshots;
CREATE POLICY serp_feature_snapshots_select ON serp_feature_snapshots
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS serp_feature_snapshots_agency_write ON serp_feature_snapshots;
CREATE POLICY serp_feature_snapshots_agency_write ON serp_feature_snapshots
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 3. Cannibalization Resolution Cohort Tracker (Before/After Proof)
CREATE TABLE IF NOT EXISTS cannibalization_resolutions (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id           TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id                UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  query                     TEXT NOT NULL,
  primary_url               TEXT NOT NULL,
  baseline_clicks_28d       INTEGER NOT NULL DEFAULT 0,
  baseline_competing_urls   INTEGER NOT NULL DEFAULT 2,
  status                    TEXT NOT NULL DEFAULT 'monitoring' CHECK (status IN ('monitoring', 'resolved')),
  resolved_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, query)
);

CREATE INDEX IF NOT EXISTS idx_cannib_resolutions_project
  ON cannibalization_resolutions(project_id, resolved_at DESC);

ALTER TABLE cannibalization_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE cannibalization_resolutions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cannibalization_resolutions_select ON cannibalization_resolutions;
CREATE POLICY cannibalization_resolutions_select ON cannibalization_resolutions
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS cannibalization_resolutions_agency_write ON cannibalization_resolutions;
CREATE POLICY cannibalization_resolutions_agency_write ON cannibalization_resolutions
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 4. Statistical GSC Anomaly Radar View (7d daily avg vs 28d baseline z-score)
CREATE OR REPLACE VIEW v_gsc_anomalies
WITH (security_invoker = true) AS
WITH daily_project AS (
  SELECT
    organization_id,
    project_id,
    metric_date,
    SUM(clicks)::numeric AS daily_clicks,
    SUM(impressions)::numeric AS daily_impressions
  FROM gsc_daily_metrics
  WHERE metric_date >= CURRENT_DATE - INTERVAL '35 days'
  GROUP BY organization_id, project_id, metric_date
),
baseline AS (
  SELECT
    organization_id,
    project_id,
    AVG(daily_clicks) FILTER (WHERE metric_date < CURRENT_DATE - INTERVAL '7 days') AS avg_clicks_base,
    STDDEV_POP(daily_clicks) FILTER (WHERE metric_date < CURRENT_DATE - INTERVAL '7 days') AS std_clicks_base,
    AVG(daily_clicks) FILTER (WHERE metric_date >= CURRENT_DATE - INTERVAL '7 days') AS avg_clicks_7d,
    AVG(daily_impressions) FILTER (WHERE metric_date < CURRENT_DATE - INTERVAL '7 days') AS avg_impr_base,
    STDDEV_POP(daily_impressions) FILTER (WHERE metric_date < CURRENT_DATE - INTERVAL '7 days') AS std_impr_base,
    AVG(daily_impressions) FILTER (WHERE metric_date >= CURRENT_DATE - INTERVAL '7 days') AS avg_impr_7d,
    COUNT(*) FILTER (WHERE metric_date < CURRENT_DATE - INTERVAL '7 days') AS baseline_days,
    COUNT(*) FILTER (WHERE metric_date >= CURRENT_DATE - INTERVAL '7 days') AS recent_days
  FROM daily_project
  GROUP BY organization_id, project_id
)
SELECT
  organization_id,
  project_id,
  ROUND(COALESCE(avg_clicks_base, 0), 2) AS baseline_avg_clicks,
  ROUND(COALESCE(avg_clicks_7d, 0), 2) AS recent_avg_clicks,
  ROUND(COALESCE(avg_impr_base, 0), 2) AS baseline_avg_impressions,
  ROUND(COALESCE(avg_impr_7d, 0), 2) AS recent_avg_impressions,
  ROUND(
    CASE
      WHEN COALESCE(std_clicks_base, 0) > 0 AND avg_clicks_7d IS NOT NULL
      THEN (avg_clicks_7d - avg_clicks_base) / std_clicks_base
      ELSE 0
    END,
    2
  ) AS clicks_z_score,
  ROUND(
    CASE
      WHEN COALESCE(std_impr_base, 0) > 0 AND avg_impr_7d IS NOT NULL
      THEN (avg_impr_7d - avg_impr_base) / std_impr_base
      ELSE 0
    END,
    2
  ) AS impressions_z_score,
  baseline_days::int,
  recent_days::int
FROM baseline;

GRANT SELECT, INSERT, UPDATE, DELETE ON serp_feature_snapshots TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON cannibalization_resolutions TO seo_app_user;
GRANT SELECT ON v_gsc_anomalies TO seo_app_user;
