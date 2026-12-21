-- ============================================================================
-- 0014 — M7–M9 GAP FIXES
--   * M7: sitelinks + real AI Overview citation flags on serp_feature_snapshots
--   * M9: broken URL sample (404/410/5xx) on sitemap_watch_snapshots
-- Existing RLS policies on both tables already cover the new columns.
-- ============================================================================

ALTER TABLE serp_feature_snapshots
  ADD COLUMN IF NOT EXISTS has_sitelinks               BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS client_has_sitelinks        BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS client_cited_in_ai_overview BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE sitemap_watch_snapshots
  ADD COLUMN IF NOT EXISTS broken_sample_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- M9 BUG FIX: autopilot drift tasks insert source = 'autopilot', which the
-- original seo_tasks.source CHECK (0008) rejected, rolling back the whole run.
ALTER TABLE seo_tasks DROP CONSTRAINT IF EXISTS seo_tasks_source_check;
ALTER TABLE seo_tasks
  ADD CONSTRAINT seo_tasks_source_check CHECK (
    source IN (
      'manual', 'battlecard', 'striking_distance', 'low_ctr', 'rank_drop',
      'cannibalization', 'content_decay', 'audit_issue', 'autopilot'
    )
  );

-- Speeds up the 14-day content_decay dedupe lookup in the nightly worker.
CREATE INDEX IF NOT EXISTS idx_seo_tasks_project_source_url
  ON seo_tasks(project_id, source, target_url, created_at DESC);
