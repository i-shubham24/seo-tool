-- 0025 — Competitor analysis page + advanced backlinks (spec 15)
-- 1. Zone B global cache for DataForSEO Labs / Backlinks intel lookups.
--    Shared across organizations (no tenant data), outside RLS like the other global caches.
CREATE TABLE IF NOT EXISTS global_intel_cache (
  intel_hash CHAR(64) PRIMARY KEY,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  country CHAR(2) NOT NULL DEFAULT 'US',
  language TEXT NOT NULL DEFAULT 'en',
  params_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  results_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  provider TEXT NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '30 days'
);

CREATE INDEX IF NOT EXISTS idx_global_intel_expires ON global_intel_cache(expires_at);
CREATE INDEX IF NOT EXISTS idx_global_intel_kind_target ON global_intel_cache(kind, target);

GRANT SELECT, INSERT, UPDATE, DELETE ON global_intel_cache TO seo_app_user;

-- 2. Top organic results per rank check, so organic share of voice and competitor
--    discovery cost $0 (rank_history keeps its existing tenant RLS policies).
ALTER TABLE rank_history ADD COLUMN IF NOT EXISTS top_results_json JSONB NOT NULL DEFAULT '[]'::jsonb;
