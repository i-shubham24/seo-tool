# 05 — Execution Roadmap & Verification Gates (For Antigravity)

## Operating Protocol for Antigravity
1. **One Milestone Per Turn:** Implement ONLY the currently requested milestone. Do not jump ahead to future milestones.
2. **Spec Compliance Check:** Before writing code for any milestone, re-read `/AGENTS.md`, the relevant `/.agents/rules/*.md` files, and `/docs/01_PRD.md`–`04_API_CONTRACTS.md`.
3. **Zero Unverified Claims:** A milestone is ONLY complete when every command under its **Verification Gate** passes with exit code `0` and concrete output is reported.
4. **Sandbox-Only Cost Safety:** During all milestones, `DATAFORSEO_ENV=sandbox` MUST remain enforced. Zero live paid API calls are allowed during development or automated tests.

---

## Milestone 1: Monorepo Foundation, Docker Stack & PostgreSQL 16 + RLS Schema

### Scope & Deliverables
1. **Workspace Tooling:**
   - Root `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.env.example`, and `.gitignore`.
   - Scaffold package manifests for `apps/web`, `apps/workers`, `packages/db`, `packages/providers`, `packages/ai`, and `packages/mcp`.
2. **Self-Hosted Docker Compose (`/docker/docker-compose.yml`):**
   - `postgres` (`postgres:16-alpine`) with init script creating `seo_migrator` + `seo_app_user` (`NOBYPASSRLS`) and persistent volume.
   - `redis` (`redis:7-alpine`) on internal bridge network `seo_internal`.
   - `crawl4ai` (`unclecode/crawl4ai:latest`, `--shm-size=1g`, `CRAWL4AI_API_TOKEN`, internal network only).
   - `openserp` (`karust/openserp:latest`, internal network only).
   - Note: Only expose `postgres`/`redis` to `127.0.0.1` in `docker-compose.override.yml` for local dev; production `docker-compose.yml` keeps them strictly internal.
3. **Database Package (`/packages/db`):**
   - Drizzle ORM schema (`/packages/db/src/schema.ts`) matching `/docs/03_DATABASE_SCHEMA.sql` verbatim (Zone 0, Zone A, Zone B).
   - SQL migration applying tables, indexes, `security_invoker = true` views (`v_gsc_keyword_cannibalization`, `v_gsc_declining_pages`, `v_org_monthly_api_spend`), RLS policies, and `seo_app_user` grants.
   - Tenant context wrapper `/packages/db/src/tenant.ts`:
     - `adminDb` (uses `DATABASE_MIGRATION_URL` — workers/migrations only).
     - `withTenantContext({ orgId, userId, role }, fn)` (uses `DATABASE_URL` as `seo_app_user`, executes `set_config(..., true)` inside a transaction).
   - Seed script (`/packages/db/src/seed.ts`) creating 2 test organizations (Org A, Org B), 4 users (1 of each role), 2 projects in Org A, 1 project in Org B, and sample GSC rows triggering cannibalization + decay views.

### Verification Gate (Must Pass Before Milestone 2)
- `docker compose up -d postgres redis` starts healthy.
- `pnpm --filter @seo/db migrate && pnpm --filter @seo/db seed` exits `0`.
- Automated Vitest integration test (`pnpm --filter @seo/db test:rls`) connects strictly as `seo_app_user` and proves:
  1. `client_viewer` (assigned to Project A1) reads Project A1 rows, sees **0 rows** for Project A2 and Org B, sees **0 rows** on `project_integrations`, `api_usage_ledger`, and unpublished `client_reports`.
  2. `client_viewer` receives a PostgreSQL RLS permission error when attempting `INSERT` or `UPDATE` on `projects` or `tracked_keywords`.
  3. `v_gsc_keyword_cannibalization` and `v_gsc_declining_pages` enforce `security_invoker = true` and return ONLY Org A rows under Org A's session context.
  4. Zone B (`global_keyword_cache`) is readable across both Org A and Org B contexts.

---

## Milestone 2: Better Auth, Multi-Tenant RBAC Guards & Dual Workspace Shell

### Scope & Deliverables
1. **Better Auth Setup (`/apps/web/src/lib/auth.ts`):**
   - Configure `better-auth` with `@better-auth/drizzle-adapter` (`provider: "pg"`), `advanced.database.joins: true`, email/password auth, and `organization` plugin with custom roles (`agency_super_admin`, `agency_analyst`, `client_admin`, `client_viewer`) and `additionalFields` (`white_label_logo_url`, `primary_color`, `monthly_api_budget_cents`, `is_archived`).
   - API route `/api/auth/[...all]/route.ts`.
2. **Server-Side RBAC Middleware (`/apps/web/src/lib/rbac.ts`):**
   - `requireSession()`, `requireAgencyRole()`, `requireSuperAdmin()`, and `getTenantDb(req)` that resolves the active membership role from Better Auth and binds `withTenantContext()`.
   - AES-256-GCM crypto utility (`/packages/db/src/crypto.ts`) for encrypting/decrypting `project_integrations` credentials.
3. **Dual UI Shell (Next.js App Router + Tailwind + shadcn/ui):**
   - `/login` and `/invite/[id]` acceptance flow.
   - `/agency/*` layout: Organization switcher, Project list, Create Org/Project modals (super admin), Manage Competitors & Tracked Keywords, API Budget Utilization widget (reading `v_org_monthly_api_spend`).
   - `/portal/*` layout: White-label header rendering `organization.white_label_logo_url` and `organization.primary_color`, strict read-only navigation (Overview, Rankings, Site Health, Reports), zero agency controls.

### Verification Gate (Must Pass Before Milestone 3)
- `pnpm --filter @seo/web typecheck && pnpm --filter @seo/web build` exits `0`.
- Automated API security test (`pnpm --filter @seo/web test:rbac`) verifies:
  1. Unauthenticated requests to `/api/portal/*`, `/api/agency/*`, `/api/admin/*` return `401`.
  2. Authenticated `client_admin` and `client_viewer` requests to ANY `/api/agency/*` or `/api/admin/*` endpoint return `403`.
  3. Authenticated `agency_analyst` requests to `/api/admin/*` return `403`.
  4. Authenticated `client_viewer` requesting `/api/portal/projects/[orgB_project_id]` returns `404` / `0 rows`.
  5. AES-256-GCM unit test verifies encrypt -> decrypt round-trip and fails cleanly on tampered auth tags.

---

## Milestone 3: Free First-Party Sync Workers & Zero-Cost SQL Intelligence Dashboards

### Scope & Deliverables
1. **BullMQ Worker Runtime (`/apps/workers`):**
   - Redis connection, queue definitions (`sync-queue`, `crawl-queue`, `serp-queue`, `content-queue`, `report-queue`), graceful shutdown, and structured logging.
2. **Free Connectors (`/packages/providers/src/free/`):**
   - `gsc.ts` (OAuth token refresh + paginated 90-day backfill & 4-day nightly incremental upsert).
   - `ga4.ts` (Organic Search daily metrics sync).
   - `bing.ts` (`GetLinkCounts` snapshot sync).
   - `openpagerank.ts` (`/v1/domains/bulk` 100-domain chunking + `/v1/usage` check + Zone B `global_domain_cache` 30-day upsert).
   - `pagespeed.ts` (Mobile CWV snapshot fetcher).
   - Include clean mock/fixture mode when `MOCK_FREE_PROVIDERS=true` for deterministic CI tests.
3. **UI Integration (`/apps/web`):**
   - Agency Project Settings: Connect OAuth flows for GSC, GA4, and Bing + manual "Sync Free Data Now" trigger button.
   - Shared Overview Dashboard (visible in both `/agency/projects/[id]` and `/portal/projects/[id]`):
     - 28-day vs. prior 28-day GSC Clicks/Impressions/CTR/Position KPI cards & trend charts.
     - OpenPageRank Client vs. Competitors authority trend chart.
     - **Keyword Cannibalization Table** (`v_gsc_keyword_cannibalization`).
     - **Declining Pages / Content Decay Table** (`v_gsc_declining_pages`).

### Verification Gate (Must Pass Before Milestone 4)
- `pnpm --filter @seo/providers test` passes Zod validation tests against real recorded JSON fixtures for GSC, GA4, Bing, OpenPageRank, and PageSpeed.
- Triggering `sync-queue` job with mocked provider fixtures populates `gsc_daily_metrics`, `ga4_daily_metrics`, `bing_backlink_snapshots`, and `global_domain_cache` with `estimated_cost_micro_usd = 0` in `api_usage_ledger`.
- Both `/agency/projects/[id]` and `/portal/projects/[id]` render non-empty charts and cannibalization/decay tables with zero console errors.

---

## Milestone 4: Technical Site Audits (`SquirrelScan`) & Regression Diff Engine

### Scope & Deliverables
1. **Audit Engine Adapter (`/packages/providers/src/audit/`):**
   - `AuditProvider` interface + `SquirrelScanProvider` spawning `NO_TELEMETRY=1 squirrel audit <url> --offline --level <level> --format json`.
   - Handles exit codes `3`, `4`, `5` cleanly (marks run `failed`, preserves prior baseline).
   - Deterministic `fingerprint_hash` generator and regression diff engine comparing current run against last `completed` run (`new`, `persisting`, `fixed` counts; never counts skipped checks as fixed).
2. **Worker Implementation (`crawl-worker`):**
   - Concurrency strictly `1` to protect VM RAM.
   - Orchestrates SquirrelScan -> persists `audit_runs` + `audit_issues` -> fetches PageSpeed CWV for homepage + top 5 GSC pages -> computes category & GEO scores (`llms.txt`, schema entities, AI bot rules).
   - Update `/docker/workers.Dockerfile` to install the `squirrel` binary and verify `squirrel --version` at build time.
3. **Site Health UI (`/apps/web`):**
   - Agency "Run Technical Audit" trigger (`surface` vs `full` toggle + optional `--disable-discovery-probes` checkbox).
   - Health Score & GEO Readiness trendline, New vs. Fixed issues badge summary, filterable Issue Explorer (Severity, Category, Diff Status), and CWV gauge cards.

### Verification Gate (Must Pass Before Milestone 5)
- Unit test verifies crawl-to-crawl diff logic:
  - Run 1 produces 5 issues -> all 5 marked `new`.
  - Run 2 removes 2 issues and adds 1 issue -> `fixed_issues_count = 2`, `new_issues_count = 1`, 3 issues marked `persisting`.
  - Simulated exit code `3` (WAF block) marks run `failed` without altering previous baseline metrics.
- End-to-end local test runs `crawl-worker` against a test URL (or local fixture server), writes valid rows to `audit_runs` and `audit_issues`, and renders them in `/portal/projects/[id]/health`.

---

## Milestone 5: Cost-First Waterfall (`OpenSERP`, `Crawl4AI`, `DataForSEO Sandbox`, `Serper`)

### Scope & Deliverables
1. **Waterfall Orchestrator (`/packages/providers/src/waterfall.ts`):**
   - Implements strict 3-tier execution (`Global Cache -> Free/Sidecar -> Budget-Gated Paid API`).
   - Enforces org monthly budget check before every paid call and records every cache hit & paid call in `api_usage_ledger`.
2. **Provider Adapters:**
   - `openserp.ts`: `/google/search` + `/extract/batch` + Redis circuit breaker (`cb:openserp:google`, opens for 6h after 3 consecutive failures/CAPTCHAs).
   - `crawl4ai.ts`: `POST /crawl` with Bearer auth, `text_mode: true`, clean Markdown/heading/schema extraction, 14-day `global_page_scrape_cache`.
   - `dataforseo.ts`: Defaults to `https://sandbox.dataforseo.com` unless `DATAFORSEO_ENV=live`. Implements:
     - Standard Queue SERP (`task_post` -> delayed BullMQ poller `tasks_ready` -> `task_get/advanced/{id}`), default `depth: 20`.
     - Labs `domain_intersection/live`, `ranked_keywords/live`, `keyword_suggestions/live` (30-day global cache).
     - Backlinks `summary/live` & `domain_intersection/live` (30-day global cache).
   - `serper.ts`: Single-query fallback adapter.
3. **Workers & Agency Research UI:**
   - `serp-worker`: Weekly cron for `tracked_keywords` (`OpenSERP` -> circuit-breaker fallback to `DataForSEO Standard Queue`).
   - Agency **Competitor & Keyword Gap Lab** (`/agency/projects/[id]/competitors`): Displays cached vs. fresh indicator, estimated call cost preview before running, and `agency_super_admin`-only "Force Refresh" toggle.

### Verification Gate (Must Pass Before Milestone 6)
- Automated Waterfall & Cost Safety test suite (`pnpm --filter @seo/providers test:waterfall`) proves:
  1. **Cross-Tenant Cache Hit:** Org A looks up keyword/competitor -> cache miss (DataForSEO Sandbox called). Org B requests the exact same keyword/competitor -> **cache hit**, `0` external HTTP requests, `estimated_cost_micro_usd = 0`.
  2. **Budget Cap Enforcement:** Setting Org A `monthly_api_budget_cents = 0` causes any cache-miss paid lookup to throw `BudgetExceededError` (HTTP `402`) BEFORE any outbound HTTP request fires.
  3. **Client Role Block:** Calling any paid waterfall endpoint with `client_admin` or `client_viewer` returns `403` before touching cache or external APIs.
  4. **Circuit Breaker Fallback:** Simulating 3 consecutive `OpenSERP` CAPTCHA errors trips `cb:openserp:google` and seamlessly routes the 4th request to `DataForSEO Standard Queue` (Sandbox).
  5. **Live Mode Guardrail:** Attempting to call DataForSEO SERP Live mode from `serp-worker` is statically disallowed/rejected.

---

## Milestone 6: AI Skills Engine (Gemini/Claude), Read-Only MCP & White-Label PDF Reports

### Scope & Deliverables
1. **AI Router & Pure-Markdown Skills (`/packages/ai`):**
   - Vercel AI SDK router (`@ai-sdk/google`, `@ai-sdk/anthropic`) resolving `fast` (Gemini Flash) vs `quality` (Claude Sonnet / Gemini Pro) purely via env vars.
   - Automatic token & micro-USD cost logging to `api_usage_ledger`.
   - Author the 4 V1 pure-Markdown skill files in `/packages/ai/skills/`:
     - `technical-fix-prioritizer.skill.md`
     - `geo-citability-audit.skill.md`
     - `competitor-gap-brief.skill.md`
     - `executive-monthly-report.skill.md`
2. **Content Brief & PDF Report Workers:**
   - `content-worker`: SERP Top-10 (`OpenSERP`/cache) -> `Crawl4AI` batch scrape -> `competitor-gap-brief` skill -> save to `content_briefs`.
   - `report-worker`: Aggregate 30-day SQL deltas -> run `executive-monthly-report` skill -> render branded HTML template (using `organization.white_label_logo_url` & `primary_color`) -> render PDF via Playwright Chromium -> store in `/data/reports/<org_id>/<report_id>.pdf` -> create `client_reports` row (`published_to_client = false`).
3. **Read-Only MCP Server (`/packages/mcp`):**
   - Stdio + Streamable HTTP MCP server exposing the 5 read-only PostgreSQL tools (`get_project_overview`, `get_audit_diff`, `get_gsc_cannibalization`, `get_declining_pages`, `get_cached_keyword_gaps`) strictly executing through `withTenantContext()` with zero paid API triggers.
4. **Agency & Portal Reporting UI:**
   - Agency: Content Brief Builder UI, AI Technical Fix Prioritizer panel, Monthly Report Draft editor with **Publish to Client** toggle.
   - Client Portal: Published Reports archive with authenticated PDF download route (`/api/portal/reports/[id]/download` verifying RLS + `published_to_client = true`).

### Verification Gate (Final V1 Sign-Off)
- Provider swap test confirms changing `AI_PROVIDER_QUALITY` between `anthropic` and `google` routes cleanly and writes accurate token + cost rows to `api_usage_ledger`.
- `report-worker` generates a non-empty, valid PDF file (`%PDF-1.x` header) on disk.
- Client Portal download test proves:
  1. `client_viewer` receives `404`/`403` when requesting an **unpublished** report PDF (`published_to_client = false`).
  2. After analyst toggles `published_to_client = true`, `client_viewer` downloads the branded PDF cleanly (HTTP `200`, `application/pdf`).
  3. Requesting Org B's published report PDF ID as Org A's `client_admin` returns `404`.
- MCP server test invokes all 5 read-only tools against seeded Postgres data and confirms zero outbound external API calls occur.
