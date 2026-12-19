# 07 — V2 Upscale Roadmap: Phase 2A ($0 Keyword Discovery, Suggest/PAA Fan-Out & Semantic Intent Clustering)

> **Milestone 7 Spec** — Extends the V1 Cost-First Data Waterfall and Competitor Lab with Semrush Keyword Magic / Ubersuggest-grade keyword expansion at **$0 API cost** by combining Google Autocomplete fan-out, OpenSERP SERP/Related extraction, GSC co-occurrence, PostgreSQL Zone B caching, and Gemini/Claude semantic clustering.

---

## 1. Architecture & Waterfall Integration

Every keyword expansion request flows through `runWithWaterfall()` in `/packages/providers/src/waterfall.ts` (strict RBAC + cache + budget guardrails):

1. **Role Guard (First):**
   - `client_admin` and `client_viewer` are strictly rejected (`403 ForbiddenRoleError` — HARD `$0` paid API allowance).
   - `forceRefresh: true` requires `agency_super_admin`.
2. **Tier 1 — Zone B Global Cache (`$0`, 30-day TTL):**
   - Canonical key: `sha256("expand:" + normalizeKeyword(seed) + ":" + upper(country) + ":" + lower(language) + ":" + maxResults)` stored in `global_keyword_cache` (`raw_payload_json.items`).
3. **Tier 2 — `$0` Free Discovery Engine (`google_suggest`):**
   - Fans out Google Autocomplete queries across:
     - Base seed
     - Question prefixes (`how`, `what`, `why`, `where`, `when`, `which`, `can`, `does`, `is`)
     - Comparison & commercial modifiers (`vs`, `alternative`, `best`, `price`, `cost`, `near me`, `for`)
     - Alphabet prefixes/suffixes (`a`–`z` capped per request batch with polite pacing and concurrency limits)
   - Normalizes, deduplicates, classifies deterministic `modifierType` (`base`, `question`, `comparison`, `commercial`, `local`, `alpha`) and heuristic search intent (`informational`, `commercial_investigation`, `transactional`, `local`, `navigational`).
   - Enriches with **SERP People-Also-Ask / Related Titles** from `OpenSERP` (when circuit is closed and enabled) and project **GSC historical impressions/clicks** (matched read-only inside tenant context).
   - Logs `provider = 'google_suggest'`, `queue_mode = 'local'`, `estimated_cost_micro_usd = 0` in `api_usage_ledger`.
   - Supports `MOCK_FREE_PROVIDERS=true` with deterministic domain-relevant fixture output for local Windows dev & CI tests.
4. **Tier 3 (Optional Upgrade Only):**
   - Clicking **"Enrich Metrics via DataForSEO ($0.01)"** explicitly calls existing `lookupKeywordMetrics()` (`DataForSEO Labs` / `global_keyword_cache`), still gated by `DATAFORSEO_ENV=sandbox` and monthly org budget caps.

---

## 2. Database Additions (`0003_keyword_clusters.sql`)

1. **`api_usage_ledger` Provider Allowlist Extension:**
   - Extend `CHECK` constraint on `api_usage_ledger.provider` to include `'google_suggest'` alongside existing providers.
2. **Zone A Tenant-Scoped Table — `keyword_clusters` (PostgreSQL RLS Enabled):**
   - `id` (`UUID` PK)
   - `organization_id` (`TEXT` FK → `organization.id` ON DELETE CASCADE)
   - `project_id` (`UUID` FK → `projects.id` ON DELETE CASCADE)
   - `seed_keyword` (`TEXT` NOT NULL)
   - `country` (`CHAR(2)` DEFAULT `'US'`)
   - `language` (`TEXT` DEFAULT `'en'`)
   - `cluster_name` (`TEXT` NOT NULL)
   - `primary_intent` (`TEXT` CHECK `IN ('informational', 'commercial_investigation', 'transactional', 'local', 'navigational', 'mixed')`)
   - `pillar_page_recommendation` (`TEXT` NOT NULL)
   - `keywords_json` (`JSONB` DEFAULT `'[]'`)
   - `summary` (`TEXT` NOT NULL)
   - `model_used` (`TEXT` NOT NULL)
   - `created_by_user_id` (`TEXT` FK → `"user"(id)` ON DELETE SET NULL)
   - `created_at`, `updated_at` (`TIMESTAMPTZ`)
   - **RLS:** `ENABLE ROW LEVEL SECURITY`; `SELECT` via `app_can_read_project(organization_id, project_id)`; `ALL` write via `agency_super_admin` or same-org `agency_analyst`.

---

## 3. AI Skill (`/packages/ai`)

- **`/packages/ai/skills/keyword-cluster-architect.skill.md`** (`tier: fast`):
  - Pure Markdown skill taking a seed keyword, existing tracked/GSC terms, and up to 120 deduplicated `$0` keyword ideas, producing structured topic clusters (`KeywordClusterArchitectOutputSchema`):
    - `seedKeyword`, `strategySummary`, `clusters[]` (`clusterName`, `primaryIntent`, `pillarPageRecommendation`, `rationale`, `keywords[]` with `keyword`, `intent`, `modifierType`, `priority`, `suggestedTargetUrl`).

---

## 4. API Routes & UI (`/apps/web`)

1. **`GET/POST /api/agency/projects/[id]/keyword-discovery`** (`requireAgencyRole()`):
   - `GET`: Lists saved `keyword_clusters` for the project plus top GSC queries for instant one-click clustering.
   - `POST` (`action: 'expand'`): Runs `$0` `discoverFreeKeywords()` through the waterfall and matches any existing GSC query stats + whether each keyword is already tracked.
   - `POST` (`action: 'cluster'`): Runs `runKeywordClusterArchitect()` over up to 120 candidate keywords, persists the generated clusters into `keyword_clusters`, and returns the saved rows.
2. **Competitor & Keyword Command Center (`/agency/projects/[id]/competitors`):**
   - Adds a first-class **Free Keyword Explorer ($0)** & **AI Topic Clusters** workspace right alongside Competitor Gap:
     - **0-Cost Keyword Discovery** tab (seed input → A–Z + Question + Comparison + Commercial fan-out with filterable modifier/intent pills, GSC match badge, one-click **Track** button, and one-click **Generate Brief** deep-link).
     - **AI Intent Clusters** button (`Cluster with AI`) grouping discovered + GSC keywords into pillar topics and saving them to PostgreSQL `keyword_clusters` so teams can turn any cluster into tracked keywords or content briefs.

---

## 5. Verification Gate (Must Pass Before Proceeding)

1. `pnpm --filter @seo/db migrate` applies `0003_keyword_clusters.sql` cleanly (`exit 0`).
2. `@seo/providers`: Unit tests verify Google Suggest XML/JSON parsing, modifier classification, canonical cache-key hashing, SSRF/rate limits, `$0` ledger logging, and `403 ForbiddenRoleError` for `client_viewer`.
3. `@seo/ai`: Unit tests verify `keyword-cluster-architect.skill.md` frontmatter loading, Zod output validation, prompt-injection delimiter wrapping, and `MockLanguageModelV4` execution.
4. `@seo/web`:
   - `typecheck`, `next build`, and `test:rbac` pass (including `403` for `client_admin`/`client_viewer` on `/api/agency/projects/[id]/keyword-discovery`).
5. Live UI check on `http://localhost:3000/agency/projects/[id]/competitors` confirms Free Keyword Discovery ($0) + AI Topic Clustering + Track Keyword work cleanly.
