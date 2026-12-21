-- ============================================================================
-- 0012 — M8 SEO SUGGESTIONS: INTERNAL LINK GRAPH & CONTENT/EEAT GRADER
-- ============================================================================

-- 1. Concrete Internal Link Anchor & Placement Suggestions
CREATE TABLE IF NOT EXISTS internal_link_suggestions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_url          TEXT NOT NULL,
  target_url          TEXT NOT NULL,
  anchor_text         TEXT NOT NULL,
  target_keyword      TEXT NOT NULL,
  reason              TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_internal_links_project_status
  ON internal_link_suggestions(project_id, status, created_at DESC);

ALTER TABLE internal_link_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal_link_suggestions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS internal_links_select ON internal_link_suggestions;
CREATE POLICY internal_links_select ON internal_link_suggestions
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS internal_links_agency_write ON internal_link_suggestions;
CREATE POLICY internal_links_agency_write ON internal_link_suggestions
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 2. On-Page Content Grader & E-E-A-T Reports (Agency Staff Only)
CREATE TABLE IF NOT EXISTS content_grade_reports (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id               UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_url               TEXT NOT NULL,
  target_keyword           TEXT NOT NULL,
  overall_score            INTEGER NOT NULL CHECK (overall_score BETWEEN 0 AND 100),
  word_count_gap           INTEGER NOT NULL DEFAULT 0,
  missing_entities_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_h2_json          JSONB NOT NULL DEFAULT '[]'::jsonb,
  eeat_checklist_json      JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_recommendations_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  model_used               TEXT NOT NULL,
  created_by_user_id       TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_content_grade_project
  ON content_grade_reports(project_id, created_at DESC);

ALTER TABLE content_grade_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE content_grade_reports FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS content_grade_agency_only ON content_grade_reports;
CREATE POLICY content_grade_agency_only ON content_grade_reports
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON internal_link_suggestions TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON content_grade_reports TO seo_app_user;
