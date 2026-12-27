-- ============================================================================
-- 0027 — ASSIGNXPERTS SECURITY AUDIT SUITE (Super-Admin-Only RLS + Zone B Cache)
-- ============================================================================
-- Security model:
--   * security_audit_runs, security_audit_issues, security_checklist_items,
--     and security_repo_connections strictly enforce app_is_agency_super_admin()
--     for ALL operations (ENABLE + FORCE ROW LEVEL SECURITY). Neither
--     agency_analyst nor client roles may read or write raw security data.
--   * security_repo_connections encrypts private tokens via AES-256-GCM
--     (@seo/db/crypto) before insert; plaintext tokens are never stored.
--   * security_audit_issues stores only masked/hashed secret snippets.
--   * security_publications allows client_admin / client_viewer SELECT ONLY when
--     published_to_client = TRUE and project belongs to their org.
--   * global_security_intel_cache lives in Zone B (non-RLS public intel cache)
--     with zero PII or tenant identifiers.
-- ============================================================================

-- 1. Security Audit Runs (Live URL, Repo/Deps, or Full Combined)
CREATE TABLE IF NOT EXISTS security_audit_runs (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id            UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  scan_type             TEXT NOT NULL CHECK (scan_type IN ('live', 'repo', 'full')),
  trigger_source        TEXT NOT NULL DEFAULT 'manual'
                          CHECK (trigger_source IN ('manual', 'scheduled', 'ci_webhook')),
  status                TEXT NOT NULL DEFAULT 'queued'
                          CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  overall_score         SMALLINT CHECK (overall_score IS NULL OR (overall_score >= 0 AND overall_score <= 100)),
  grade                 TEXT CHECK (grade IS NULL OR grade IN ('A+', 'A', 'B', 'C', 'D', 'F')),
  critical_count        INTEGER NOT NULL DEFAULT 0 CHECK (critical_count >= 0),
  high_count            INTEGER NOT NULL DEFAULT 0 CHECK (high_count >= 0),
  medium_count          INTEGER NOT NULL DEFAULT 0 CHECK (medium_count >= 0),
  low_count             INTEGER NOT NULL DEFAULT 0 CHECK (low_count >= 0),
  info_count            INTEGER NOT NULL DEFAULT 0 CHECK (info_count >= 0),
  category_scores_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary_json          JSONB NOT NULL DEFAULT '{}'::jsonb,
  tool_versions_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message         TEXT,
  created_by_user_id    TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  started_at            TIMESTAMPTZ,
  completed_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_audit_runs_project
  ON security_audit_runs(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_audit_runs_org_status
  ON security_audit_runs(organization_id, status);

-- 2. Security Audit Issues (Masked evidence + regression diffing)
CREATE TABLE IF NOT EXISTS security_audit_issues (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id       TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id            UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_id                UUID NOT NULL REFERENCES security_audit_runs(id) ON DELETE CASCADE,
  category              TEXT NOT NULL,
  rule_id               TEXT NOT NULL,
  cwe_id                TEXT,
  owasp_ref             TEXT,
  checklist_item_keys   TEXT[] NOT NULL DEFAULT '{}',
  severity              TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'info')),
  status                TEXT NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open', 'accepted_risk', 'false_positive', 'fixed')),
  diff_status           TEXT NOT NULL DEFAULT 'new'
                          CHECK (diff_status IN ('new', 'persisting', 'fixed')),
  url_or_file           TEXT NOT NULL,
  line_number           INTEGER CHECK (line_number IS NULL OR line_number >= 1),
  title                 TEXT NOT NULL,
  description           TEXT,
  evidence_masked       TEXT,
  recommendation        TEXT,
  ai_fix_json           JSONB,
  fingerprint_hash      CHAR(64) NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_issues_run_sev
  ON security_audit_issues(run_id, severity);
CREATE INDEX IF NOT EXISTS idx_security_issues_project_fp
  ON security_audit_issues(project_id, fingerprint_hash);
CREATE INDEX IF NOT EXISTS idx_security_issues_project_status
  ON security_audit_issues(project_id, status);

-- 3. 103-Point Pre-Launch Checklist + Architecture & Resilience Scorecard
CREATE TABLE IF NOT EXISTS security_checklist_items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id     TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  checklist_scope     TEXT NOT NULL DEFAULT 'production_103'
                        CHECK (checklist_scope IN ('production_103', 'architecture_resilience')),
  item_key            TEXT NOT NULL,
  item_number         INTEGER,
  section             TEXT NOT NULL,
  title               TEXT NOT NULL,
  verification_mode   TEXT NOT NULL CHECK (verification_mode IN ('auto_live', 'auto_repo', 'manual_qa')),
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pass', 'fail', 'warn', 'pending', 'not_applicable')),
  auto_source         TEXT,
  evidence_summary    TEXT,
  notes               TEXT,
  updated_by_user_id  TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_security_checklist_project_item UNIQUE (project_id, checklist_scope, item_key)
);

CREATE INDEX IF NOT EXISTS idx_security_checklist_project_scope
  ON security_checklist_items(project_id, checklist_scope, status);

-- 4. Encrypted Repository Connections for Code/Lockfile Audits
CREATE TABLE IF NOT EXISTS security_repo_connections (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id      TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id           UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  provider             TEXT NOT NULL DEFAULT 'github'
                         CHECK (provider IN ('github', 'gitlab', 'upload')),
  repo_url             TEXT NOT NULL,
  default_branch       TEXT NOT NULL DEFAULT 'main',
  is_private           BOOLEAN NOT NULL DEFAULT FALSE,
  encrypted_token      TEXT,
  encryption_iv        TEXT,
  encryption_auth_tag  TEXT,
  last_scanned_commit  TEXT,
  last_scanned_at      TIMESTAMPTZ,
  last_error           TEXT,
  created_by_user_id   TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Sanitized Client Grade Publications (Optional; zero raw paths/secrets)
CREATE TABLE IF NOT EXISTS security_publications (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id         TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  project_id              UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_id                  UUID REFERENCES security_audit_runs(id) ON DELETE SET NULL,
  overall_score           SMALLINT NOT NULL CHECK (overall_score >= 0 AND overall_score <= 100),
  grade                   TEXT NOT NULL CHECK (grade IN ('A+', 'A', 'B', 'C', 'D', 'F')),
  category_scores_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  checklist_passed_count  INTEGER NOT NULL DEFAULT 0 CHECK (checklist_passed_count >= 0),
  checklist_total_count   INTEGER NOT NULL DEFAULT 103 CHECK (checklist_total_count >= 0),
  executive_summary       TEXT,
  published_to_client     BOOLEAN NOT NULL DEFAULT FALSE,
  published_by_user_id    TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  published_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_publications_project
  ON security_publications(project_id, published_at DESC);

-- 6. Zone B Global Security Intel Cache (Non-RLS; public data only, ZERO PII)
CREATE TABLE IF NOT EXISTS global_security_intel_cache (
  cache_hash    CHAR(64) PRIMARY KEY,
  source        TEXT NOT NULL CHECK (
                  source IN (
                    'mdn_observatory',
                    'crtsh',
                    'osv_batch',
                    'safe_browsing',
                    'urlhaus',
                    'abuseipdb',
                    'ssllabs'
                  )
                ),
  subject_key   TEXT NOT NULL,
  payload_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  fetched_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at    TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days')
);

CREATE INDEX IF NOT EXISTS idx_global_security_cache_expires
  ON global_security_intel_cache(expires_at);

-- ============================================================================
-- MANDATORY ROW-LEVEL SECURITY (ENABLE + FORCE)
-- ============================================================================
ALTER TABLE security_audit_runs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_audit_runs        FORCE ROW LEVEL SECURITY;
ALTER TABLE security_audit_issues      ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_audit_issues      FORCE ROW LEVEL SECURITY;
ALTER TABLE security_checklist_items   ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_checklist_items   FORCE ROW LEVEL SECURITY;
ALTER TABLE security_repo_connections  ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_repo_connections  FORCE ROW LEVEL SECURITY;
ALTER TABLE security_publications      ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_publications      FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS security_audit_runs_super_admin_only ON security_audit_runs;
CREATE POLICY security_audit_runs_super_admin_only ON security_audit_runs
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS security_audit_issues_super_admin_only ON security_audit_issues;
CREATE POLICY security_audit_issues_super_admin_only ON security_audit_issues
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS security_checklist_super_admin_only ON security_checklist_items;
CREATE POLICY security_checklist_super_admin_only ON security_checklist_items
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS security_repo_connections_super_admin_only ON security_repo_connections;
CREATE POLICY security_repo_connections_super_admin_only ON security_repo_connections
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS security_publications_super_admin_all ON security_publications;
CREATE POLICY security_publications_super_admin_all ON security_publications
  FOR ALL
  USING (app_is_agency_super_admin())
  WITH CHECK (app_is_agency_super_admin());

DROP POLICY IF EXISTS security_publications_client_published_read ON security_publications;
CREATE POLICY security_publications_client_published_read ON security_publications
  FOR SELECT
  USING (
    app_current_role() IN ('client_admin', 'client_viewer')
    AND published_to_client = TRUE
    AND app_can_read_project(organization_id, project_id)
  );

-- Grants for restricted runtime role
GRANT SELECT, INSERT, UPDATE, DELETE ON security_audit_runs         TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON security_audit_issues       TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON security_checklist_items    TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON security_repo_connections   TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON security_publications       TO seo_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON global_security_intel_cache TO seo_app_user;
