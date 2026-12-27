-- ============================================================================
-- 0028 — MULTI-REPO SUPPORT (Separate Frontend / Backend / Infra Repositories)
-- ============================================================================

ALTER TABLE security_repo_connections
  DROP CONSTRAINT IF EXISTS security_repo_connections_project_id_key;

ALTER TABLE security_repo_connections
  ADD COLUMN IF NOT EXISTS repo_role TEXT NOT NULL DEFAULT 'fullstack'
    CHECK (repo_role IN ('fullstack', 'frontend', 'backend', 'infra')),
  ADD COLUMN IF NOT EXISTS repo_label TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_security_repo_project_url'
  ) THEN
    ALTER TABLE security_repo_connections
      ADD CONSTRAINT uq_security_repo_project_url UNIQUE (project_id, repo_url);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_security_repo_project
  ON security_repo_connections(project_id, repo_role);
