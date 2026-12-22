-- 0021: Full-site Lighthouse scans (self-hosted Lighthouse + Chromium in the workers image).

CREATE TABLE IF NOT EXISTS lighthouse_page_scans (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id    TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id         UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  batch_id           UUID NOT NULL,
  url                TEXT NOT NULL,
  form_factor        TEXT NOT NULL DEFAULT 'mobile' CHECK (form_factor IN ('mobile', 'desktop')),
  status             TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'error')),
  error_message      TEXT,
  performance        SMALLINT CHECK (performance BETWEEN 0 AND 100),
  accessibility      SMALLINT CHECK (accessibility BETWEEN 0 AND 100),
  best_practices     SMALLINT CHECK (best_practices BETWEEN 0 AND 100),
  seo                SMALLINT CHECK (seo BETWEEN 0 AND 100),
  lcp_ms             INTEGER,
  cls                NUMERIC(6, 3),
  tbt_ms             INTEGER,
  opportunities_json JSONB NOT NULL DEFAULT '[]',
  scanned_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lighthouse_scans_project ON lighthouse_page_scans(project_id, scanned_at DESC);
CREATE INDEX IF NOT EXISTS idx_lighthouse_scans_batch ON lighthouse_page_scans(batch_id);

ALTER TABLE lighthouse_page_scans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lighthouse_page_scans_select ON lighthouse_page_scans;
CREATE POLICY lighthouse_page_scans_select ON lighthouse_page_scans
  FOR SELECT USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS lighthouse_page_scans_agency_write ON lighthouse_page_scans;
CREATE POLICY lighthouse_page_scans_agency_write ON lighthouse_page_scans
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON lighthouse_page_scans TO seo_app_user;
