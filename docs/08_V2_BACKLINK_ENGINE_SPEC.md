# 08 — V2 Upscale Roadmap: Phase 2B ($0 Common Crawl Backlink Graph & Broken-Link Outreach Engine)

> **Milestone 8 Spec** — Replicates Ahrefs/Semrush referring-footprint inspection and broken-link building at **$0 API cost** using Common Crawl's public CDX Index API, OpenPageRank/Bing authority signals, SSRF-guarded outbound broken-link scanning, Zone B 14–30 day shared caching, and an AI outreach pitch skill (`broken-link-outreach.skill.md`).

---

## 1. Architecture & Waterfall Integration

All backlink & broken-link requests flow through `runWithWaterfall()` in `/packages/providers/src/waterfall.ts`:

1. **Role Guard:** `client_admin` and `client_viewer` are rejected with `403 ForbiddenRoleError` (`$0` hard cap). Only `agency_super_admin` and `agency_analyst` may execute scans; `forceRefresh: true` requires `agency_super_admin`.
2. **Tier 1 — Zone B Shared Cache (`$0`):**
   - **Domain Index Footprint (30-day TTL):** Cached in `global_domain_cache` (without overwriting existing OpenPageRank columns — using `COALESCE`).
   - **Competitor Broken-Link Prospects (14-day TTL):** Cached in `global_competitor_gap_cache` (`gap_type = 'broken_link_prospects'`).
3. **Tier 2 — Free / Public Infrastructure (`$0`):**
   - **Common Crawl Index Client (`commoncrawl`):** Queries `https://index.commoncrawl.org/collinfo.json` to find the latest crawl archive, then queries the CDX API (`*.domain/*` JSONL/NDJSON, bounded `limit`) to retrieve indexed URL footprint, MIME coverage, and high-value resource/blog candidate pages.
   - **Outbound Broken-Link Scanner (`broken_link_scanner`):** Inspects candidate competitor resource/blog pages (via `Crawl4AI` when configured or SSRF-guarded HTTP fetch with strict `validateHttpTargetUrl()`), extracts external `<a href>` targets, checks HTTP status (`HEAD` → fallback `GET` on `405`, max 15 links/page, max 8 pages/scan), and returns `404`/`410`/unreachable dead link prospects with anchor text.
   - Both log `estimated_cost_micro_usd = 0`, `queue_mode = 'local'` in `api_usage_ledger`.
   - `MOCK_FREE_PROVIDERS=true` supplies deterministic fixtures for local Windows dev & CI tests.
4. **Tier 3 (Optional Upgrade Only):**
   - Agencies needing Ahrefs-scale live link intersection still retain DataForSEO Backlinks (`$0.02`/call, Sandbox-default, budget-gated) inside Competitors & Gap.

---

## 2. Database Additions (`0004_backlink_prospects.sql`)

1. **Extend `api_usage_ledger` Provider Allowlist:** Add `'commoncrawl'` and `'broken_link_scanner'`.
2. **Extend `global_competitor_gap_cache.gap_type` CHECK:** Allow `'broken_link_prospects'`.
3. **Zone A Tenant-Scoped Table — `backlink_outreach_prospects` (PostgreSQL RLS Enabled):**
   - `id` (`UUID` PK)
   - `organization_id` (`TEXT` FK → `organization.id` ON DELETE CASCADE)
   - `project_id` (`UUID` FK → `projects.id` ON DELETE CASCADE)
   - `competitor_domain` (`TEXT` NOT NULL)
   - `source_url` (`TEXT` NOT NULL)
   - `broken_url` (`TEXT` NOT NULL)
   - `anchor_text` (`TEXT` NOT NULL DEFAULT `''`)
   - `http_status` (`INTEGER` NOT NULL)
   - `recommended_replacement_url` (`TEXT` NOT NULL)
   - `outreach_subject` (`TEXT` NOT NULL)
   - `outreach_pitch` (`TEXT` NOT NULL)
   - `status` (`TEXT` CHECK `IN ('new', 'pitched', 'won', 'dismissed')` DEFAULT `'new'`)
   - `created_by_user_id` (`TEXT` FK → `"user"(id)` ON DELETE SET NULL)
   - `created_at` / `updated_at` (`TIMESTAMPTZ`)
   - `UNIQUE(project_id, source_url, broken_url)`
   - **RLS:** `ENABLE ROW LEVEL SECURITY`; `SELECT` via `app_can_read_project(organization_id, project_id)`; `ALL` write for `agency_super_admin` and same-org `agency_analyst`.

---

## 3. AI Skill (`/packages/ai`)

- **`/packages/ai/skills/broken-link-outreach.skill.md`** (`tier: fast`):
  - Takes dead outbound links found on competitor/industry resource pages (`sourceUrl`, `brokenUrl`, `anchorText`, `httpStatus`), the client's normalized domain, and synced GSC/site pages, returning `BrokenLinkOutreachOutputSchema`:
    - Concise personalized outreach subject lines, non-spammy editor pitches referencing the exact broken URL/anchor text, and recommended replacement URLs on the client site.

---

## 4. API Routes & UI (`/apps/web`)

1. **`GET/POST/PATCH /api/agency/projects/[id]/backlinks`** (`requireAgencyRole()`):
   - `GET`: Returns saved `backlink_outreach_prospects`, project authority snapshot (`global_domain_cache`), Bing backlink snapshots, and active competitors.
   - `POST` (`action: 'free_domain_audit' | 'scan_broken_links' | 'generate_outreach'`):
     - Runs Common Crawl footprint audit, dead outbound link discovery, and AI outreach generation saved into PostgreSQL.
   - `PATCH`: Updates prospect workflow status (`new` / `pitched` / `won` / `dismissed`).
2. **Agency UI (`/agency/projects/[id]/backlinks`):**
   - Clean project page & sub-nav tab **Backlinks** showing Authority Footprint ($0), Competitor Broken-Link Scanner, and AI Outreach CRM table.

---

## 5. Verification Gate

1. `pnpm --filter @seo/db migrate` applies `0004_backlink_prospects.sql`; `@seo/db test:rls` proves `backlink_outreach_prospects` RLS blocks `client_viewer` writes and isolates Org A/Org B.
2. `@seo/providers` tests verify Common Crawl CDX NDJSON parsing, external anchor extraction, SSRF target validation, `$0` ledger logging, and Zone B caching.
3. `@seo/ai` tests verify `broken-link-outreach.skill.md` frontmatter, Zod schema validation, and mock execution.
4. `@seo/web` passes `typecheck`, `next build`, and `test:rbac` (`401`/`403` enforcement on `/api/agency/projects/[id]/backlinks`).
