-- ============================================================================
-- 0003 — PHASE 2A: $0 KEYWORD ENGINE EXTENSION & KEYWORD CLUSTERS (TENANT RLS)
-- Adds google_suggest to api_usage_ledger provider allowlist and introduces
-- tenant-scoped keyword_clusters table with strict PostgreSQL RLS.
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
      'google_suggest', 'dataforseo', 'serper', 'gemini', 'claude'
    )
  );

CREATE TABLE IF NOT EXISTS keyword_clusters (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id             TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id                  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seed_keyword                TEXT NOT NULL,
  country                     CHAR(2) NOT NULL DEFAULT 'US',
  language                    TEXT NOT NULL DEFAULT 'en',
  cluster_name                TEXT NOT NULL,
  primary_intent              TEXT NOT NULL CHECK (
    primary_intent IN (
      'informational',
      'commercial_investigation',
      'transactional',
      'local',
      'navigational',
      'mixed'
    )
  ),
  pillar_page_recommendation  TEXT NOT NULL,
  keywords_json               JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary                     TEXT NOT NULL,
  model_used                  TEXT NOT NULL,
  created_by_user_id          TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_keyword_clusters_project
  ON keyword_clusters(project_id, created_at DESC);

ALTER TABLE keyword_clusters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS keyword_clusters_select ON keyword_clusters;
CREATE POLICY keyword_clusters_select ON keyword_clusters
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS keyword_clusters_agency_write ON keyword_clusters;
CREATE POLICY keyword_clusters_agency_write ON keyword_clusters
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON keyword_clusters TO seo_app_user;
