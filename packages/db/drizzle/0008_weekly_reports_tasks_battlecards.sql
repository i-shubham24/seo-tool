-- ============================================================================
-- 0008 — WEEKLY SEO REPORTS, SPRINT TASKS & COMPETITOR BATTLECARDS
-- ============================================================================

-- 1. Extend client_reports to support Weekly & Monthly reports cleanly
ALTER TABLE client_reports
  ADD COLUMN IF NOT EXISTS report_type TEXT NOT NULL DEFAULT 'monthly'
    CHECK (report_type IN ('monthly', 'weekly'));

CREATE INDEX IF NOT EXISTS idx_client_reports_type
  ON client_reports(project_id, report_type, period_end DESC);

-- 2. Weekly SEO Sprint & Improvement Tasks (feeds Weekly Reports & Client Portal)
CREATE TABLE IF NOT EXISTS seo_tasks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title               TEXT NOT NULL,
  description         TEXT,
  category            TEXT NOT NULL DEFAULT 'on_page' CHECK (
    category IN ('technical', 'content', 'on_page', 'backlinks', 'cwv', 'geo', 'competitor_gap', 'other')
  ),
  priority            TEXT NOT NULL DEFAULT 'medium' CHECK (
    priority IN ('critical', 'high', 'medium', 'low')
  ),
  status              TEXT NOT NULL DEFAULT 'todo' CHECK (
    status IN ('todo', 'in_progress', 'done', 'deferred')
  ),
  effort              TEXT NOT NULL DEFAULT 'medium' CHECK (
    effort IN ('low', 'medium', 'high')
  ),
  source              TEXT NOT NULL DEFAULT 'manual' CHECK (
    source IN ('manual', 'battlecard', 'striking_distance', 'low_ctr', 'rank_drop', 'cannibalization', 'content_decay', 'audit_issue')
  ),
  target_url          TEXT,
  target_keyword      TEXT,
  competitor_domain   TEXT,
  assignee_name       TEXT,
  week_bucket         TEXT NOT NULL DEFAULT 'this_week' CHECK (
    week_bucket IN ('this_week', 'next_week', 'backlog')
  ),
  due_date            DATE,
  client_visible      BOOLEAN NOT NULL DEFAULT TRUE,
  completed_at        TIMESTAMPTZ,
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_seo_tasks_project_status
  ON seo_tasks(project_id, status, week_bucket, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_seo_tasks_completed_at
  ON seo_tasks(project_id, completed_at DESC)
  WHERE status = 'done';

ALTER TABLE seo_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_tasks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS seo_tasks_select ON seo_tasks;
CREATE POLICY seo_tasks_select ON seo_tasks
  FOR SELECT
  USING (
    app_can_read_project(organization_id, project_id)
    AND (app_is_agency_staff() OR client_visible = TRUE)
  );

DROP POLICY IF EXISTS seo_tasks_agency_write ON seo_tasks;
CREATE POLICY seo_tasks_agency_write ON seo_tasks
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

-- 3. Deep Competitor "Why They Outrank Us" Battlecards (Agency Staff Only)
CREATE TABLE IF NOT EXISTS competitor_battlecards (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  competitor_domain   TEXT NOT NULL,
  comparison_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
  ai_analysis_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  model_used          TEXT NOT NULL,
  created_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_competitor_battlecards_project
  ON competitor_battlecards(project_id, competitor_domain, created_at DESC);

ALTER TABLE competitor_battlecards ENABLE ROW LEVEL SECURITY;
ALTER TABLE competitor_battlecards FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS competitor_battlecards_agency_select ON competitor_battlecards;
CREATE POLICY competitor_battlecards_agency_select ON competitor_battlecards
  FOR SELECT
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

DROP POLICY IF EXISTS competitor_battlecards_agency_write ON competitor_battlecards;
CREATE POLICY competitor_battlecards_agency_write ON competitor_battlecards
  FOR ALL
  USING (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  )
  WITH CHECK (
    app_is_agency_super_admin()
    OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON seo_tasks TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON competitor_battlecards TO seo_app_user;
