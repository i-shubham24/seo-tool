-- 0024: Publish to client (spec 14): frozen copies of what the client portal may show.

CREATE TABLE IF NOT EXISTS client_publications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  published_by        TEXT,
  published_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  audit_run_id        UUID,
  page_check_batch_id UUID,
  sections            TEXT[] NOT NULL DEFAULT '{}',
  snapshot_json       JSONB NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_client_publications_project ON client_publications(project_id, published_at DESC);

ALTER TABLE client_publications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_publications_select ON client_publications;
CREATE POLICY client_publications_select ON client_publications
  FOR SELECT USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS client_publications_agency_write ON client_publications;
CREATE POLICY client_publications_agency_write ON client_publications
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON client_publications TO seo_app_user;

-- A Page check batch is publishable only once the worker has finished writing it.
ALTER TABLE page_inspections ADD COLUMN IF NOT EXISTS batch_completed_at TIMESTAMPTZ;
-- Batches written before this column existed are long finished.
UPDATE page_inspections SET batch_completed_at = inspected_at
  WHERE batch_completed_at IS NULL AND inspected_at < NOW() - INTERVAL '30 minutes';
