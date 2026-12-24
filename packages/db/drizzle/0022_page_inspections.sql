-- 0022: Page Inspector (spec 13, phase 1): per-page browser checks with screenshots.

CREATE TABLE IF NOT EXISTS page_inspections (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  batch_id             UUID NOT NULL,
  url                  TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'error')),
  error_message        TEXT,
  score                SMALLINT CHECK (score BETWEEN 0 AND 100),
  category_scores_json JSONB NOT NULL DEFAULT '{}',
  issues_json          JSONB NOT NULL DEFAULT '[]',
  metrics_json         JSONB NOT NULL DEFAULT '{}',
  screenshot_mobile    TEXT,
  screenshot_desktop   TEXT,
  inspected_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_page_inspections_project ON page_inspections(project_id, inspected_at DESC);
CREATE INDEX IF NOT EXISTS idx_page_inspections_batch ON page_inspections(batch_id);

ALTER TABLE page_inspections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS page_inspections_select ON page_inspections;
CREATE POLICY page_inspections_select ON page_inspections
  FOR SELECT USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS page_inspections_agency_write ON page_inspections;
CREATE POLICY page_inspections_agency_write ON page_inspections
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON page_inspections TO seo_app_user;
