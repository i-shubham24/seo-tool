-- ============================================================================
-- 0007 — PHASE 2E: GROWTH PLAYBOOK ARTIFACTS & WHITE-LABEL ALERT SETTINGS
-- ============================================================================

CREATE TABLE IF NOT EXISTS growth_playbook_artifacts (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  artifact_type       TEXT NOT NULL CHECK (
    artifact_type IN ('schema_jsonld', 'internal_links', 'programmatic_seo')
  ),
  target_topic        TEXT NOT NULL,
  output_json         JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_used          TEXT NOT NULL,
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_growth_artifacts_project
  ON growth_playbook_artifacts(project_id, artifact_type, created_at DESC);

ALTER TABLE growth_playbook_artifacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS growth_playbook_artifacts_select ON growth_playbook_artifacts;
CREATE POLICY growth_playbook_artifacts_select ON growth_playbook_artifacts
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS growth_playbook_artifacts_agency_write ON growth_playbook_artifacts;
CREATE POLICY growth_playbook_artifacts_agency_write ON growth_playbook_artifacts
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- Organization Alert & White-Label Settings (Strictly Agency Staff Only — Zero Client Visibility)
CREATE TABLE IF NOT EXISTS organization_alert_settings (
  id                              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id                 TEXT NOT NULL UNIQUE REFERENCES organization(id) ON DELETE CASCADE,
  custom_portal_domain            TEXT,
  digest_webhook_url              TEXT,
  digest_email_to                 TEXT,
  notify_on_report_publish        BOOLEAN NOT NULL DEFAULT TRUE,
  notify_on_critical_regression   BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_user_id              TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE organization_alert_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_alert_settings_select ON organization_alert_settings;
CREATE POLICY org_alert_settings_select ON organization_alert_settings
  FOR SELECT
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

DROP POLICY IF EXISTS org_alert_settings_super_admin_write ON organization_alert_settings;
CREATE POLICY org_alert_settings_super_admin_write ON organization_alert_settings
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON growth_playbook_artifacts TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON organization_alert_settings TO seo_app_user;
