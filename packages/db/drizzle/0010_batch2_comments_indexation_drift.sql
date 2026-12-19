-- ============================================================================
-- 0010 — TASK COMMENTS/APPROVALS, GSC URL INSPECTION & SEO DRIFT GUARD
-- ============================================================================

-- 1. Client approval state on sprint tasks
ALTER TABLE seo_tasks
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending', 'approved', 'changes_requested')),
  ADD COLUMN IF NOT EXISTS approved_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

-- 2. Task Comments (Agency staff + client_admin on client_visible tasks; client_viewer read-only)
CREATE TABLE IF NOT EXISTS task_comments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id             UUID NOT NULL REFERENCES seo_tasks(id) ON DELETE CASCADE,
  author_user_id      TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  author_name         TEXT NOT NULL,
  author_role         TEXT NOT NULL,
  body                TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_task_comments_task
  ON task_comments(task_id, created_at ASC);

ALTER TABLE task_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_comments FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS task_comments_select ON task_comments;
CREATE POLICY task_comments_select ON task_comments
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM seo_tasks t
      WHERE t.id = task_comments.task_id
        AND app_can_read_project(t.organization_id, t.project_id)
        AND (app_is_agency_staff() OR t.client_visible = TRUE)
    )
  );

DROP POLICY IF EXISTS task_comments_insert ON task_comments;
CREATE POLICY task_comments_insert ON task_comments
  FOR INSERT
  WITH CHECK (
    (
      app_is_agency_super_admin()
      OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
      OR (
        app_current_role() = 'client_admin'
        AND organization_id = app_current_org_id()
        AND EXISTS (
          SELECT 1 FROM seo_tasks t
          WHERE t.id = task_comments.task_id
            AND t.project_id = task_comments.project_id
            AND t.client_visible = TRUE
        )
      )
    )
  );

-- Allow client_admin to update ONLY approval fields via server-enforced API on client_visible tasks
DROP POLICY IF EXISTS seo_tasks_client_admin_approve ON seo_tasks;
CREATE POLICY seo_tasks_client_admin_approve ON seo_tasks
  FOR UPDATE
  USING (
    app_current_role() = 'client_admin'
    AND organization_id = app_current_org_id()
    AND client_visible = TRUE
  )
  WITH CHECK (
    app_current_role() = 'client_admin'
    AND organization_id = app_current_org_id()
    AND client_visible = TRUE
  );

-- 3. GSC URL Inspection / Indexation Monitor Snapshots (Free official API)
CREATE TABLE IF NOT EXISTS url_inspection_snapshots (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id               UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  inspected_url            TEXT NOT NULL,
  verdict                  TEXT NOT NULL DEFAULT 'VERDICT_UNSPECIFIED',
  coverage_state           TEXT,
  indexing_state           TEXT,
  page_fetch_state         TEXT,
  last_crawl_time          TIMESTAMPTZ,
  google_canonical         TEXT,
  user_canonical           TEXT,
  mobile_usability_verdict TEXT,
  rich_results_verdict     TEXT,
  raw_json                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  inspected_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_url_inspection_project
  ON url_inspection_snapshots(project_id, inspected_at DESC);

ALTER TABLE url_inspection_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE url_inspection_snapshots FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS url_inspection_select ON url_inspection_snapshots;
CREATE POLICY url_inspection_select ON url_inspection_snapshots
  FOR SELECT
  USING (app_can_read_project(organization_id, project_id));

DROP POLICY IF EXISTS url_inspection_agency_write ON url_inspection_snapshots;
CREATE POLICY url_inspection_agency_write ON url_inspection_snapshots
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 4. SEO Contract Drift Baselines (Agency-only — catches dropped schema/noindex/canonical shifts)
CREATE TABLE IF NOT EXISTS seo_drift_baselines (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_url          TEXT NOT NULL,
  baseline_json       JSONB NOT NULL DEFAULT '{}'::jsonb,
  latest_json         JSONB NOT NULL DEFAULT '{}'::jsonb,
  drift_detected      BOOLEAN NOT NULL DEFAULT FALSE,
  drift_summary_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_checked_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, target_url)
);

CREATE INDEX IF NOT EXISTS idx_seo_drift_project
  ON seo_drift_baselines(project_id, drift_detected, last_checked_at DESC);

ALTER TABLE seo_drift_baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_drift_baselines FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS seo_drift_agency_only ON seo_drift_baselines;
CREATE POLICY seo_drift_agency_only ON seo_drift_baselines
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT ON task_comments TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON url_inspection_snapshots TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON seo_drift_baselines TO seo_app_user;
