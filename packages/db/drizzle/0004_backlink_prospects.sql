-- ============================================================================
-- 0004 — PHASE 2B: $0 COMMON CRAWL BACKLINKS & BROKEN-LINK OUTREACH PROSPECTS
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
      'dataforseo', 'serper', 'gemini', 'claude'
    )
  );

DO $$
DECLARE
  gap_constraint TEXT;
BEGIN
  SELECT conname INTO gap_constraint
  FROM pg_constraint
  WHERE conrelid = 'global_competitor_gap_cache'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%gap_type%';

  IF gap_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE global_competitor_gap_cache DROP CONSTRAINT %I', gap_constraint);
  END IF;
END
$$;

ALTER TABLE global_competitor_gap_cache
  ADD CONSTRAINT global_competitor_gap_cache_gap_type_check CHECK (
    gap_type IN ('keyword_intersection', 'backlink_intersection', 'broken_link_prospects')
  );

CREATE TABLE IF NOT EXISTS backlink_outreach_prospects (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id             TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id                  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  competitor_domain           TEXT NOT NULL,
  source_url                  TEXT NOT NULL,
  broken_url                  TEXT NOT NULL,
  anchor_text                 TEXT NOT NULL DEFAULT '',
  http_status                 INTEGER NOT NULL,
  recommended_replacement_url TEXT NOT NULL,
  outreach_subject            TEXT NOT NULL,
  outreach_pitch              TEXT NOT NULL,
  status                      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'pitched', 'won', 'dismissed')),
  created_by_user_id          TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, source_url, broken_url)
);

CREATE INDEX IF NOT EXISTS idx_backlink_prospects_project
  ON backlink_outreach_prospects(project_id, status, created_at DESC);

ALTER TABLE backlink_outreach_prospects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS backlink_outreach_prospects_select ON backlink_outreach_prospects;
CREATE POLICY backlink_outreach_prospects_select ON backlink_outreach_prospects
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS backlink_outreach_prospects_agency_write ON backlink_outreach_prospects;
CREATE POLICY backlink_outreach_prospects_agency_write ON backlink_outreach_prospects
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON backlink_outreach_prospects TO seo_app_user;
