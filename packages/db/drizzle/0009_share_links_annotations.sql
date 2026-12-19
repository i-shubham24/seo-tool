-- ============================================================================
-- 0009 — SHAREABLE CLIENT SNAPSHOT LINKS & TRAFFIC CHART ANNOTATIONS
-- ============================================================================

-- 1. Traffic & Ranking Chart Annotations (Connects SEO work to graph lifts)
CREATE TABLE IF NOT EXISTS project_annotations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  annotation_date     DATE NOT NULL,
  title               TEXT NOT NULL,
  description         TEXT,
  category            TEXT NOT NULL DEFAULT 'seo_fix' CHECK (
    category IN ('seo_fix', 'content', 'algorithm_update', 'backlinks', 'technical', 'other')
  ),
  client_visible      BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_annotations_project_date
  ON project_annotations(project_id, annotation_date DESC);

ALTER TABLE project_annotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_annotations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_annotations_select ON project_annotations;
CREATE POLICY project_annotations_select ON project_annotations
  FOR SELECT
  USING (
    app_can_read_project(organization_id, project_id)
    AND (app_is_agency_staff() OR client_visible = TRUE)
  );

DROP POLICY IF EXISTS project_annotations_agency_write ON project_annotations;
CREATE POLICY project_annotations_agency_write ON project_annotations
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 2. Shareable Read-Only Client Snapshot Links (Agency-managed, hashed tokens)
CREATE TABLE IF NOT EXISTS report_share_links (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  report_id           UUID REFERENCES client_reports(id) ON DELETE SET NULL,
  token_hash          CHAR(64) NOT NULL UNIQUE,
  label               TEXT NOT NULL,
  expires_at          TIMESTAMPTZ,
  revoked_at          TIMESTAMPTZ,
  view_count          INTEGER NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  last_viewed_at      TIMESTAMPTZ,
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_report_share_links_project
  ON report_share_links(project_id, created_at DESC);

ALTER TABLE report_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_share_links FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS report_share_links_agency_only ON report_share_links;
CREATE POLICY report_share_links_agency_only ON report_share_links
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON project_annotations TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON report_share_links TO seo_app_user;
