-- 0023: Page Inspector phase 2 (AI review). Results are kept per inspected page; content_hash
-- lets an unchanged page reuse its last review instead of paying for a new one.

ALTER TABLE page_inspections ADD COLUMN IF NOT EXISTS ai_review_json JSONB;
ALTER TABLE page_inspections ADD COLUMN IF NOT EXISTS content_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_page_inspections_content_hash ON page_inspections(project_id, content_hash);
