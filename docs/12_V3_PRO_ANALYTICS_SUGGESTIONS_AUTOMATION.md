# 12 — V3 Pro Analytics, SEO Suggestion Engine & Autopilot Automation Blueprint

> **Execution Protocol:** Follow `/AGENTS.md`, `/.agents/rules/database-rls.md`, `/.agents/rules/security-rbac.md`, and `/.agents/rules/cost-waterfall.md`. Implement **one milestone at a time (M7 → M8 → M9 → M10)** with explicit verification tests before advancing. Keep `DATAFORSEO_ENV=sandbox` during all development and automated tests.

---

## 1. Architecture & Cost Principles
- **Zero SaaS Bloat:** Every new feature reuses PostgreSQL 16 (RLS + `seo_app_user`), Redis 7 + BullMQ (`@seo/workers`), `SquirrelScan`, `Crawl4AI`, `OpenSERP`, `Serper.dev` (14d cache), `DataForSEO` (30d cache), and Vercel AI SDK (`@seo/ai`).
- **Hard Client `$0` Guardrail:** `client_admin` and `client_viewer` NEVER trigger live external API calls, BullMQ scrape jobs, or ad-hoc LLM calls. All portal views read strictly from pre-synced PostgreSQL tables.
- **SSRF & Validation Guardrails:** Every URL input, sitemap fetch, and CMS webhook MUST pass Zod validation + `validateHttpTargetUrl()` (blocking loopback, link-local, RFC 1918, and internal Docker hostnames).

---

## 2. Optional APIs, Open-Source Repos & AI Skills

### A. Free / Already-Ready Data Sources (`$0` Tier)
1. **Google Search Console + GA4 + Bing + OpenPageRank + CrUX + Wikidata + IndexNow:** Already wired in `/packages/providers/src/free/`.
2. **Google Cloud Natural Language API** *(Free tier: 5,000 units/month)* — Optional add-on using the existing GCP project for entity salience scoring when grading content drafts vs. competitors.
3. **Resend / SMTP (`nodemailer`)** *(Resend Free: 3,000 emails/month, or existing business SMTP)* — Enables real HTML email delivery for Monday Weekly Digests alongside Slack/Teams webhooks.

### B. Optional Low-Cost Paid APIs (Budget-Gated)
- **Serper.dev** *(already active)*: Also supports `/maps`, `/places`, and `peopleAlsoAsk` / `answerBox` / `aiOverview` SERP feature extraction from existing search responses at **0 extra credits per query**.
- **DataForSEO** *(pending verification at `app.dataforseo.com`)*: Unlocks historical keyword search volume, KD, and backlink intersection.

### C. Open-Source Libraries & New Pure-Markdown AI Skills
- **`fast-xml-parser`** (MIT, zero native deps) — Streamlined XML sitemap & sitemap-index parsing for the Automated Sitemap Watcher (`M9`).
- **`linkinator`** (MIT, optional worker utility) — Fast internal/external link verification complement to `SquirrelScan`.
- **New Pure-Markdown Skills (`/packages/ai/skills/`, `SKILL_NAMES` allowlist + Zod schemas):**
  1. `ctr-title-meta-optimizer.skill.md` (`tier: fast`) — Rewrites low-CTR titles/descriptions using live SERP pixel lengths + competitor SERP patterns.
  2. `content-grader-eeat.skill.md` (`tier: quality`) — Scores draft/live copy vs. top-5 SERP competitors across subtopics, Wikidata entities, E-E-A-T proof, and schema gaps.

---

## 3. Milestone Roadmap

### Milestone 7 — Pro Analytics: SERP Features, Revenue Attribution & Anomaly Radar
**Goal:** Upgrade `/agency` and `/portal` analytics from raw click counts to business-impact and SERP-feature intelligence.

1. **Database (`0011_pro_analytics.sql`):**
   - Add `avg_conversion_value_cents` (`INTEGER NOT NULL DEFAULT 0`) and `currency` (`TEXT NOT NULL DEFAULT 'USD'`) on `projects`.
   - Create `serp_feature_snapshots` (`project_id`, `keyword_id`, `query`, `country`, `has_featured_snippet`, `has_paa`, `has_local_pack`, `has_ai_overview`, `client_owns_snippet`, `competitor_owner_domain`, `captured_at`) with project-read RLS + agency-write RLS.
   - Create `cannibalization_resolutions` (`project_id`, `query`, `primary_url`, `baseline_clicks_28d`, `baseline_competing_urls`, `status`, `resolved_at`) with RLS to track before/after click consolidation.
   - Create SQL view `v_gsc_anomalies` (`security_invoker = true`) comparing trailing 7d vs. 28d daily mean + standard deviation to separate statistical anomalies from normal weekly dips.
2. **Backend & API:**
   - Extend `serper.ts` schema to parse `answerBox`, `peopleAlsoAsk`, `places` (Local Pack), and `sitelinks` from Serper responses (`0` extra credit cost).
   - `GET /api/agency/projects/[id]/pro-analytics` + `$0` `GET /api/portal/projects/[id]/pro-analytics` (revenue-weighted top pages, SERP feature ownership, anomaly alerts, and cannibalization resolution lift).
3. **UI (`/components/analytics/ProAnalyticsPanel.tsx`):**
   - Estimated Revenue Pipeline widget, SERP Feature Ownership Matrix, Anomaly Alerts strip, and Cannibalization Before/After Cohort card.
4. **Verification Gate:** `test:rls` proves cross-tenant isolation on `serp_feature_snapshots` & `v_gsc_anomalies`; `test:rbac` proves `403` for clients on mutations; Recharts visualizations verified in Dark/Light mode.

---

### Milestone 8 — AI SEO Suggestion Tools: CTR Optimizer, Internal Link Graph & Content Grader
**Goal:** Replace generic advice with exact copy, exact anchor placements, and live draft grading.

1. **Database (`0012_seo_suggestions.sql`):**
   - Create `internal_link_suggestions` (`project_id`, `source_url`, `target_url`, `anchor_text`, `reason`, `target_keyword`, `status` `pending|applied|dismissed`, `created_at`) with RLS.
   - Create `content_grade_reports` (`project_id`, `target_url`, `target_keyword`, `overall_score`, `word_count_gap`, `missing_entities_json`, `missing_h2_json`, `eeat_checklist_json`, `ai_recommendations_json`, `created_at`) with agency-only RLS.
2. **AI Skills & Providers:**
   - Add `ctr-title-meta-optimizer.skill.md` and `content-grader-eeat.skill.md` + strict Zod output schemas in `/packages/ai/src/schemas.ts`.
   - Build `/packages/providers/src/free/internal-link-graph.ts`: cross-references crawled internal links (`audit_issues` / `onpage-compare`) with GSC striking-distance pages (positions 4–20) to propose concrete `(source_url, anchor_text, target_url)` triples.
3. **UI:**
   - **CTR Optimizer Modal/Drawer** on Project Overview (low-CTR pages -> 3 AI title/meta variants + Desktop/Mobile Google pixel-width preview + one-click *"Create Sprint Task"*).
   - **Internal Link Placement Table** + **On-Page Content Grader & E-E-A-T Scorer** inside `/agency/projects/[id]/briefs` (with `Wikidata` entity gap check).
4. **Verification Gate:** Vitest unit tests for Zod schemas (`ctr-title-meta-optimizer`, `content-grader-eeat`) with `MockLanguageModelV4`; link-graph unit tests; RBAC tests verifying `403` for client roles.

---

### Milestone 9 — SEO Automation Engine: BullMQ Autopilot, Sitemap Watcher & Email Digests
**Goal:** Hands-free nightly/weekly monitoring, regression alerting, and scheduled client reporting.

1. **Database (`0013_automation_schedules.sql`):**
   - Create `project_automations` (`project_id`, `enable_nightly_sync`, `enable_decay_auto_tasks`, `enable_weekly_drift_guard`, `enable_sitemap_watcher`, `enable_monday_digest`, `enable_indexnow_on_done`, `sitemap_url`, `last_run_at`, `last_status`) with RLS.
   - Create `sitemap_watch_snapshots` (`project_id`, `sitemap_url`, `total_urls`, `added_urls_json`, `removed_urls_json`, `broken_sample_json`, `checked_at`) with RLS.
2. **Workers (`/apps/workers`) & Providers:**
   - `packages/providers/src/free/sitemap-watcher.ts` using `fast-xml-parser` + `validateHttpTargetUrl()`.
   - Extend `sync-worker` / `report-worker` with idempotent BullMQ repeatable schedules (`cron`):
     - Nightly GSC/GA4 sync + auto-creation of `content_decay` draft `seo_tasks` when top pages drop `>20%` clicks (deduped per 14 days).
     - Weekly `seo_drift_baselines` re-check + webhook/email alert on `critical` drift.
     - Monday `08:00` weekly PDF generation + `digestWebhookUrl` / SMTP email delivery (`nodemailer` / `RESEND_API_KEY`).
   - Hook `PATCH /api/agency/projects/[id]/tasks` (`status -> 'done'`) to optionally auto-ping **IndexNow** when `enable_indexnow_on_done` is active and `INDEXNOW_KEY` is configured.
3. **UI:**
   - **Autopilot Settings Card** inside `/agency/settings/integrations` and per-project toggle strip + Sitemap Diff viewer in `/health`.
4. **Verification Gate:** Unit tests for sitemap XML diffing + decay task deduplication; `MOCK_FREE_PROVIDERS=true` & `MOCK_AI_PROVIDER=true` worker smoke tests exit `0`; `test:rbac` passes.

---

### Milestone 10 — Optional CMS Auto-Publish Connectors (WordPress & Shopify)
**Goal:** Push `client_admin`-approved title/meta/JSON-LD updates safely to live CMS sites.

1. **Database (`0014_cms_connections.sql`):**
   - Create `project_cms_connections` (`project_id`, `cms_type` `'wordpress'|'shopify'`, `site_url`, `encrypted_credentials`, `encryption_iv`, `encryption_auth_tag`, `status`) with agency-only RLS (`seo_app_user` NEVER reads decrypted tokens in client routes).
2. **Security Invariant:**
   - Only `agency_super_admin` can save/rotate CMS credentials (AES-256-GCM encrypted via `@seo/db/crypto.ts`).
   - Publishing a meta/schema update requires an `approved` sprint task (or explicit `agency_super_admin` confirmation) and logs an entry in `project_annotations` automatically so traffic lifts are tracked on the chart.
3. **Verification Gate:** AES-256-GCM credential test, SSRF validation on CMS URLs, `403` for `agency_analyst` & all client roles on credential writes.
