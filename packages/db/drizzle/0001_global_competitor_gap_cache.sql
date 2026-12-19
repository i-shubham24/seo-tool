-- ============================================================================
-- 0001 — ADDITIVE ZONE B GLOBAL CACHE TABLE: global_competitor_gap_cache
-- Non-RLS shared cross-tenant cache for public domain-pair SEO gaps.
-- Never store client IDs or private metadata in Zone B tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS global_competitor_gap_cache (
  -- sha256(gap_type || ':' || lower(domain_a) || ':' || lower(domain_b) || ':' || upper(country) || ':' || lower(language) || ':' || row_limit)
  gap_hash          CHAR(64) PRIMARY KEY,
  gap_type          TEXT NOT NULL CHECK (gap_type IN ('keyword_intersection', 'backlink_intersection')),
  domain_a          TEXT NOT NULL,
  domain_b          TEXT NOT NULL,
  country           CHAR(2) NOT NULL DEFAULT 'US',
  language          TEXT NOT NULL DEFAULT 'en',
  row_limit         INTEGER NOT NULL DEFAULT 100,
  results_json      JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_payload_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  provider          TEXT NOT NULL,
  fetched_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at        TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days')
);

CREATE INDEX IF NOT EXISTS idx_global_gap_expires ON global_competitor_gap_cache(expires_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON global_competitor_gap_cache TO seo_app_user;
