-- 0026: Saved insights (docs/17). The last result of each paid or AI action, kept per project
-- so a page refresh shows it again instead of asking the user to pay for it a second time.
-- One row per (project, feature, input_key); running the action again overwrites the row.

CREATE TABLE IF NOT EXISTS saved_insights (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id  TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  feature          TEXT NOT NULL,
  input_key        TEXT NOT NULL DEFAULT '',
  input_json       JSONB NOT NULL DEFAULT '{}',
  result_json      JSONB NOT NULL,
  created_by       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_saved_insights UNIQUE (project_id, feature, input_key)
);
CREATE INDEX IF NOT EXISTS idx_saved_insights_project_feature
  ON saved_insights(project_id, feature, created_at DESC);

ALTER TABLE saved_insights ENABLE ROW LEVEL SECURITY;

-- Agency tools only: client roles never read or write these rows.
DROP POLICY IF EXISTS saved_insights_agency_all ON saved_insights;
CREATE POLICY saved_insights_agency_all ON saved_insights
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON saved_insights TO seo_app_user;
