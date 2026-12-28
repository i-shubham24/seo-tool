-- ============================================================================
-- 0029 — SELF-IMPROVING EVOLVE ENGINE (SEO + SECURITY CLOSED-LOOP LEARNING)
-- ============================================================================

-- 1. Learned Security Rule Feedback & False-Positive Calibrations
CREATE TABLE IF NOT EXISTS security_rule_feedback (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id          TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id               UUID REFERENCES projects(id) ON DELETE CASCADE,
  issue_id                 UUID REFERENCES security_audit_issues(id) ON DELETE SET NULL,
  rule_id                  TEXT NOT NULL,
  file_pattern             TEXT,
  language_ext             TEXT,
  snippet_fingerprint      TEXT,
  feedback_type            TEXT NOT NULL DEFAULT 'false_positive'
                             CHECK (feedback_type IN ('false_positive', 'confirmed', 'accepted_risk', 'rule_gap')),
  reason                   TEXT,
  learned_suppression_regex TEXT,
  critic_confidence        INTEGER NOT NULL DEFAULT 0,
  is_active                BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id       TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sec_rule_feedback_active
  ON security_rule_feedback(organization_id, rule_id, is_active, created_at DESC);

-- 2. SEO Action Impact & Outcome Calibration Ledger
CREATE TABLE IF NOT EXISTS seo_outcome_ledger (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id           UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id              UUID REFERENCES seo_tasks(id) ON DELETE SET NULL,
  target_url           TEXT,
  change_category      TEXT NOT NULL DEFAULT 'on_page',
  skill_name           TEXT,
  prompt_version       TEXT,
  baseline_clicks      INTEGER NOT NULL DEFAULT 0,
  baseline_impressions INTEGER NOT NULL DEFAULT 0,
  baseline_ctr         NUMERIC(6,4) NOT NULL DEFAULT 0,
  baseline_position    NUMERIC(6,2) NOT NULL DEFAULT 0,
  post_clicks          INTEGER NOT NULL DEFAULT 0,
  post_impressions     INTEGER NOT NULL DEFAULT 0,
  post_ctr             NUMERIC(6,4) NOT NULL DEFAULT 0,
  post_position        NUMERIC(6,2) NOT NULL DEFAULT 0,
  window_days          INTEGER NOT NULL DEFAULT 14,
  effectiveness_score  INTEGER NOT NULL DEFAULT 50 CHECK (effectiveness_score BETWEEN 0 AND 100),
  verdict              TEXT NOT NULL DEFAULT 'neutral' CHECK (verdict IN ('win', 'neutral', 'regression')),
  measured_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP INDEX IF EXISTS uq_seo_outcome_task_window;
CREATE UNIQUE INDEX IF NOT EXISTS uq_seo_outcome_task_window
  ON seo_outcome_ledger(task_id, window_days);

CREATE INDEX IF NOT EXISTS idx_seo_outcome_project_score
  ON seo_outcome_ledger(project_id, verdict, measured_at DESC);

-- 3. Masked Platform Runtime Incidents (Self-Healing Bug Queue)
CREATE TABLE IF NOT EXISTS platform_incidents (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  suite               TEXT NOT NULL DEFAULT 'platform' CHECK (suite IN ('seo', 'security', 'platform')),
  source              TEXT NOT NULL CHECK (source IN ('api_5xx', 'worker_exception', 'client_error', 'hydration_mismatch', 'qa_regression')),
  fingerprint_hash    CHAR(64) NOT NULL,
  severity            TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  route_or_worker     TEXT NOT NULL,
  masked_message      TEXT NOT NULL,
  masked_context_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurrence_count    INTEGER NOT NULL DEFAULT 1,
  status              TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reproduced', 'pr_opened', 'resolved', 'ignored')),
  first_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_incidents_org_fp
  ON platform_incidents(organization_id, fingerprint_hash);

CREATE INDEX IF NOT EXISTS idx_platform_incidents_status
  ON platform_incidents(status, last_seen_at DESC);

-- 4. Autonomous Evolve Proposals (Fixes, Calibrations, PRs)
CREATE TABLE IF NOT EXISTS evolve_proposals (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id           UUID REFERENCES projects(id) ON DELETE CASCADE,
  suite                TEXT NOT NULL CHECK (suite IN ('seo', 'security', 'platform')),
  proposal_kind        TEXT NOT NULL CHECK (proposal_kind IN ('bug_fix', 'fp_calibration', 'skill_tuning', 'new_check', 'feature_upgrade')),
  title                TEXT NOT NULL,
  rationale            TEXT NOT NULL,
  incident_id          UUID REFERENCES platform_incidents(id) ON DELETE SET NULL,
  target_repo_url      TEXT,
  branch_name          TEXT,
  pr_url               TEXT,
  pr_number            INTEGER,
  patch_summary        TEXT,
  regression_test_code TEXT,
  verification_status  TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'tests_passed', 'tests_failed', 'merged', 'rejected')),
  tests_output_masked  TEXT,
  ai_vendor            TEXT NOT NULL DEFAULT 'google',
  ai_model             TEXT,
  created_by_user_id   TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evolve_proposals_org_created
  ON evolve_proposals(organization_id, created_at DESC);

-- 5. Global AI Skill Benchmark Ledger (Non-PII skill prompt metrics)
CREATE TABLE IF NOT EXISTS skill_eval_runs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  skill_name        TEXT NOT NULL,
  suite             TEXT NOT NULL CHECK (suite IN ('seo', 'security')),
  version_tag       TEXT NOT NULL,
  dataset_count     INTEGER NOT NULL DEFAULT 0,
  passed_count      INTEGER NOT NULL DEFAULT 0,
  pass_rate         INTEGER NOT NULL DEFAULT 0 CHECK (pass_rate BETWEEN 0 AND 100),
  avg_quality_score INTEGER NOT NULL DEFAULT 0 CHECK (avg_quality_score BETWEEN 0 AND 100),
  promoted          BOOLEAN NOT NULL DEFAULT FALSE,
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_skill_eval_runs_skill
  ON skill_eval_runs(skill_name, created_at DESC);

-- ============================================================================
-- MANDATORY ROW-LEVEL SECURITY (ENABLE + FORCE)
-- ============================================================================
ALTER TABLE security_rule_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_rule_feedback FORCE ROW LEVEL SECURITY;
ALTER TABLE seo_outcome_ledger     ENABLE ROW LEVEL SECURITY;
ALTER TABLE seo_outcome_ledger     FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_incidents     ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_incidents     FORCE ROW LEVEL SECURITY;
ALTER TABLE evolve_proposals       ENABLE ROW LEVEL SECURITY;
ALTER TABLE evolve_proposals       FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sec_rule_feedback_super_admin_only ON security_rule_feedback;
CREATE POLICY sec_rule_feedback_super_admin_only ON security_rule_feedback
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS seo_outcome_ledger_tenant_read ON seo_outcome_ledger;
CREATE POLICY seo_outcome_ledger_tenant_read ON seo_outcome_ledger
  FOR ALL
  USING (
    organization_id = app_current_org_id()
    AND app_can_read_project(organization_id, project_id)
  )
  WITH CHECK (
    organization_id = app_current_org_id()
    AND app_is_agency_staff()
  );

DROP POLICY IF EXISTS platform_incidents_super_admin_only ON platform_incidents;
CREATE POLICY platform_incidents_super_admin_only ON platform_incidents
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS evolve_proposals_super_admin_only ON evolve_proposals;
CREATE POLICY evolve_proposals_super_admin_only ON evolve_proposals
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seo_app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON security_rule_feedback TO seo_app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON seo_outcome_ledger     TO seo_app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON platform_incidents     TO seo_app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON evolve_proposals       TO seo_app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON skill_eval_runs        TO seo_app_user;
  END IF;
END
$$;
