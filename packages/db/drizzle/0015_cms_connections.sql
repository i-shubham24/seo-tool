-- ============================================================================
-- 0015 — M10 OPTIONAL CMS AUTO-PUBLISH (WordPress & Shopify)
-- ============================================================================
-- Security model:
--   * Credentials are AES-256-GCM encrypted by @seo/db/crypto before insert.
--   * Agency staff may READ connection metadata (never decrypted secrets in SQL).
--   * Only agency_super_admin may INSERT / UPDATE / DELETE connections.
--   * Client roles have no access to either table.
-- ============================================================================

CREATE TABLE IF NOT EXISTS project_cms_connections (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id        TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id             UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  cms_type               TEXT NOT NULL CHECK (cms_type IN ('wordpress', 'shopify')),
  site_url               TEXT NOT NULL,
  account_label          TEXT,
  seo_plugin             TEXT NOT NULL DEFAULT 'none'
                           CHECK (seo_plugin IN ('none', 'yoast', 'rankmath')),
  encrypted_credentials  TEXT NOT NULL,
  encryption_iv          TEXT NOT NULL,
  encryption_auth_tag    TEXT NOT NULL,
  status                 TEXT NOT NULL DEFAULT 'active'
                           CHECK (status IN ('active', 'error', 'disabled')),
  last_verified_at       TIMESTAMPTZ,
  last_error             TEXT,
  created_by_user_id     TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id)
);

ALTER TABLE project_cms_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE project_cms_connections FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cms_connections_agency_read ON project_cms_connections;
CREATE POLICY cms_connections_agency_read ON project_cms_connections
  FOR SELECT
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

DROP POLICY IF EXISTS cms_connections_super_admin_insert ON project_cms_connections;
CREATE POLICY cms_connections_super_admin_insert ON project_cms_connections
  FOR INSERT
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS cms_connections_super_admin_update ON project_cms_connections;
CREATE POLICY cms_connections_super_admin_update ON project_cms_connections
  FOR UPDATE
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS cms_connections_super_admin_delete ON project_cms_connections;
CREATE POLICY cms_connections_super_admin_delete ON project_cms_connections
  FOR DELETE
  USING (app_is_agency_super_admin());

-- Proposed on-page changes live on the task so the client approves exactly what ships.
ALTER TABLE seo_tasks
  ADD COLUMN IF NOT EXISTS publish_payload_json JSONB;

-- Audit trail of every publish attempt (and dry runs are never written here).
CREATE TABLE IF NOT EXISTS cms_publish_log (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  connection_id        UUID REFERENCES project_cms_connections(id) ON DELETE SET NULL,
  task_id              UUID REFERENCES seo_tasks(id) ON DELETE SET NULL,
  cms_type             TEXT NOT NULL CHECK (cms_type IN ('wordpress', 'shopify')),
  target_url           TEXT NOT NULL,
  cms_object_type      TEXT,
  cms_object_id        TEXT,
  changes_json         JSONB NOT NULL DEFAULT '[]'::jsonb,
  status               TEXT NOT NULL CHECK (status IN ('published', 'failed')),
  error_message        TEXT,
  approval_basis       TEXT NOT NULL CHECK (approval_basis IN ('client_approved', 'super_admin_override')),
  annotation_id        UUID REFERENCES project_annotations(id) ON DELETE SET NULL,
  published_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cms_publish_log_project
  ON cms_publish_log(project_id, created_at DESC);

ALTER TABLE cms_publish_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE cms_publish_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cms_publish_log_agency_only ON cms_publish_log;
CREATE POLICY cms_publish_log_agency_only ON cms_publish_log
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON project_cms_connections TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON cms_publish_log TO seo_app_user;
