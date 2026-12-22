-- ============================================================================
-- 0018 — ANOMALY RADAR ON SEARCH CONSOLE PROPERTY TOTALS
-- ============================================================================
-- v_gsc_anomalies summed the (date, query, page) rows, which miss anonymised
-- queries (Aurex: ~0.2 clicks/day shown vs ~3.5 real). Use gsc_site_daily
-- totals where synced, falling back to the old sum for other projects. The
-- 7-day window ends on the latest synced day, like Search Console.
-- ============================================================================

CREATE OR REPLACE VIEW v_gsc_anomalies
WITH (security_invoker = true) AS
WITH site_daily AS (
  SELECT organization_id, project_id, metric_date,
         clicks::numeric AS daily_clicks, impressions::numeric AS daily_impressions
  FROM gsc_site_daily
  WHERE country = '*' AND metric_date >= CURRENT_DATE - INTERVAL '40 days'
),
legacy_daily AS (
  SELECT organization_id, project_id, metric_date,
         SUM(clicks)::numeric AS daily_clicks, SUM(impressions)::numeric AS daily_impressions
  FROM gsc_daily_metrics g
  WHERE metric_date >= CURRENT_DATE - INTERVAL '40 days'
    AND NOT EXISTS (SELECT 1 FROM gsc_site_daily s WHERE s.project_id = g.project_id AND s.country = '*')
  GROUP BY organization_id, project_id, metric_date
),
daily_project AS (
  SELECT * FROM site_daily
  UNION ALL
  SELECT * FROM legacy_daily
),
anchored AS (
  SELECT d.*, MAX(metric_date) OVER (PARTITION BY project_id) AS latest
  FROM daily_project d
),
windowed AS (
  SELECT * FROM anchored WHERE metric_date > latest - 35
),
baseline AS (
  SELECT
    organization_id,
    project_id,
    AVG(daily_clicks) FILTER (WHERE metric_date <= latest - 7) AS avg_clicks_base,
    STDDEV_POP(daily_clicks) FILTER (WHERE metric_date <= latest - 7) AS std_clicks_base,
    AVG(daily_clicks) FILTER (WHERE metric_date > latest - 7) AS avg_clicks_7d,
    AVG(daily_impressions) FILTER (WHERE metric_date <= latest - 7) AS avg_impr_base,
    STDDEV_POP(daily_impressions) FILTER (WHERE metric_date <= latest - 7) AS std_impr_base,
    AVG(daily_impressions) FILTER (WHERE metric_date > latest - 7) AS avg_impr_7d,
    COUNT(*) FILTER (WHERE metric_date <= latest - 7) AS baseline_days,
    COUNT(*) FILTER (WHERE metric_date > latest - 7) AS recent_days
  FROM windowed
  GROUP BY organization_id, project_id
)
SELECT
  organization_id,
  project_id,
  ROUND(COALESCE(avg_clicks_base, 0), 2) AS baseline_avg_clicks,
  ROUND(COALESCE(avg_clicks_7d, 0), 2) AS recent_avg_clicks,
  ROUND(COALESCE(avg_impr_base, 0), 2) AS baseline_avg_impressions,
  ROUND(COALESCE(avg_impr_7d, 0), 2) AS recent_avg_impressions,
  ROUND(CASE WHEN COALESCE(std_clicks_base, 0) > 0 AND avg_clicks_7d IS NOT NULL
             THEN (avg_clicks_7d - avg_clicks_base) / std_clicks_base ELSE 0 END, 2) AS clicks_z_score,
  ROUND(CASE WHEN COALESCE(std_impr_base, 0) > 0 AND avg_impr_7d IS NOT NULL
             THEN (avg_impr_7d - avg_impr_base) / std_impr_base ELSE 0 END, 2) AS impressions_z_score,
  baseline_days::int,
  recent_days::int
FROM baseline;

GRANT SELECT ON v_gsc_anomalies TO seo_app_user;
