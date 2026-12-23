-- ============================================================================
-- 0019 — DAILY, DEVICE AND CITY-LEVEL RANK TRACKING
-- ============================================================================
-- * track_frequency gains 'daily'.
-- * location_name (optional) pins a check to a city, e.g. "Melbourne,Victoria,Australia".
--   NULL keeps the country-level check used so far.
-- * The same keyword may now be tracked in several cities, so the uniqueness
--   rule includes the location.
-- ============================================================================

DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    WHERE con.conrelid = 'tracked_keywords'::regclass
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%track_frequency%'
  LOOP
    EXECUTE format('ALTER TABLE tracked_keywords DROP CONSTRAINT %I', c);
  END LOOP;
END
$$;

ALTER TABLE tracked_keywords
  ADD CONSTRAINT tracked_keywords_track_frequency_check
  CHECK (track_frequency IN ('daily', 'weekly', 'biweekly', 'monthly'));

ALTER TABLE tracked_keywords ADD COLUMN IF NOT EXISTS location_name TEXT;
ALTER TABLE tracked_keywords DROP CONSTRAINT IF EXISTS tracked_keywords_location_name_len;
ALTER TABLE tracked_keywords
  ADD CONSTRAINT tracked_keywords_location_name_len
  CHECK (location_name IS NULL OR char_length(location_name) BETWEEN 2 AND 120);

ALTER TABLE tracked_keywords DROP CONSTRAINT IF EXISTS uq_tracked_keywords;
CREATE UNIQUE INDEX IF NOT EXISTS uq_tracked_keywords_location
  ON tracked_keywords (project_id, normalized_keyword, country, device, COALESCE(location_name, ''));
