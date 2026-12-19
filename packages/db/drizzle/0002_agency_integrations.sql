-- ============================================================================
-- 0002 — SHARED AGENCY-LEVEL INTEGRATIONS & PROJECT BINDINGS
-- Allows the agency to connect Google (OAuth / Service Account) and Bing (API key)
-- once and bind projects across organizations with zero client visibility.
-- ============================================================================

CREATE TABLE IF NOT EXISTS agency_integrations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider            TEXT NOT NULL CHECK (provider IN ('google', 'bing')),
  auth_type           TEXT NOT NULL CHECK (auth_type IN ('oauth', 'service_account', 'api_key')),
  account_label       TEXT NOT NULL,
  account_email       TEXT,
  encrypted_secret    TEXT NOT NULL,
  encryption_iv       TEXT NOT NULL,
  encryption_auth_tag TEXT NOT NULL,
  scopes              TEXT[] NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'expired', 'error')),
  last_verified_at    TIMESTAMPTZ,
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agency_integrations_provider
  ON agency_integrations(provider, status);

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS google_agency_integration_id UUID REFERENCES agency_integrations(id) ON DELETE SET NULL;

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS bing_agency_integration_id UUID REFERENCES agency_integrations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_projects_google_agency_int
  ON projects(google_agency_integration_id);

CREATE INDEX IF NOT EXISTS idx_projects_bing_agency_int
  ON projects(bing_agency_integration_id);

-- Strictly isolate agency_integrations via PostgreSQL RLS (zero client visibility)
ALTER TABLE agency_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_integrations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agency_integrations_select ON agency_integrations;
CREATE POLICY agency_integrations_select ON agency_integrations
  FOR SELECT
  USING (app_current_role() IN ('agency_super_admin', 'agency_analyst'));

DROP POLICY IF EXISTS agency_integrations_insert ON agency_integrations;
CREATE POLICY agency_integrations_insert ON agency_integrations
  FOR INSERT
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS agency_integrations_update ON agency_integrations;
CREATE POLICY agency_integrations_update ON agency_integrations
  FOR UPDATE
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS agency_integrations_delete ON agency_integrations;
CREATE POLICY agency_integrations_delete ON agency_integrations
  FOR DELETE
  USING (app_is_agency_super_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON agency_integrations TO seo_app_user;
