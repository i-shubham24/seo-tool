-- ============================================================================
-- 0013 — M9 SEO AUTOMATION AUTOPILOT & SITEMAP WATCHER
-- ============================================================================

CREATE TABLE IF NOT EXISTS project_automations (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id            TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id                 UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  enable_nightly_sync        BOOLEAN NOT NULL DEFAULT TRUE,
  enable_decay_auto_tasks    BOOLEAN NOT NULL DEFAULT FALSE,
  enable_weekly_drift_guard  BOOLEAN NOT NULL DEFAULT FALSE,
  enable_sitemap_watcher     BOOLEAN NOT NULL DEFAULT FALSE,
  enable_monday_digest       BOOLEAN NOT NULL DEFAULT FALSE,
  enable_indexnow_on_done    BOOLEAN NOT NULL DEFAULT FALSE,
  sitemap_url                TEXT,
  last_run_at                TIMESTAMPTZ,
  last_status                TEXT,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE project_automations ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_automations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_automations_select ON project_automations;
CREATE POLICY project_automations_select ON project_automations
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS project_automations_agency_write ON project_automations;
CREATE POLICY project_automations_agency_write ON project_automations
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

CREATE TABLE IF NOT EXISTS sitemap_watch_snapshots (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sitemap_url         TEXT NOT NULL,
  total_urls          INTEGER NOT NULL DEFAULT 0,
  urls_json           JSONB NOT NULL DEFAULT '[]'::jsonb,
  added_urls_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  removed_urls_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
  checked_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sitemap_watch_project
  ON sitemap_watch_snapshots(project_id, checked_at DESC);

ALTER TABLE sitemap_watch_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE sitemap_watch_snapshots FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sitemap_watch_select ON sitemap_watch_snapshots;
CREATE POLICY sitemap_watch_select ON sitemap_watch_snapshots
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS sitemap_watch_agency_write ON sitemap_watch_snapshots;
CREATE POLICY sitemap_watch_agency_write ON sitemap_watch_snapshots
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON project_automations TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON sitemap_watch_snapshots TO seo_app_user;
