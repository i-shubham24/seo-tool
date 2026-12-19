# 02 — System Architecture & Engineering Blueprint

## 1. Architectural Overview (5-Layer Topology)

The platform is a **greenfield `pnpm` TypeScript monorepo** deployed via Docker Compose on a single self-hosted Linux VM (Oracle Cloud Always Free ARM64 or $5–$10/mo VPS behind Cloudflare).

1. **Layer 1 — Unified Web Portal (`/apps/web`):** Next.js (App Router, TypeScript, Tailwind CSS, shadcn/ui) serving both the `/agency/*` Workspace and `/portal/*` White-Label Client Portal from a single codebase.
2. **Layer 2 — Auth, RBAC & RLS Gateway (`/apps/web` + `/packages/db`):** Better Auth (`@better-auth/drizzle-adapter` + `organization` plugin) validating sessions, enforcing server-side role guards, and binding PostgreSQL RLS session variables (`SET LOCAL`) inside every tenant-scoped DB transaction.
3. **Layer 3 — Cost-First Provider Waterfall (`/packages/providers`):** Uniform TypeScript provider adapters implementing strict 3-tier fallback (`Global Cache -> Free/Local Engine -> Budget-Gated Paid API`) with Zod payload validation.
4. **Layer 4 — Async Workers & Sidecar Engines (`/apps/workers` + `/docker`):** Redis 7 + BullMQ workers orchestrating local `SquirrelScan` CLI audits, `Crawl4AI` scraping, `OpenSERP` lookups, nightly GSC/GA4/Bing/OpenPageRank syncs, and PDF report generation.
5. **Layer 5 — AI Skills & Read-Only MCP (`/packages/ai` + `/packages/mcp`):** Vercel AI SDK multi-model router (Gemini + Claude), pure-Markdown `SKILL.md` prompt templates, and a read-only PostgreSQL-backed MCP server.

---

## 2. Locked-In Stack & Docker Compose Service Map

Target VM minimum spec: **2 vCPU / 4 GB RAM** (Recommended: **Oracle Cloud Always Free 2–4 Ampere A1 ARM OCPUs / 12–24 GB RAM**).

| Container / Service | Image / Runtime | Internal Port | RAM Budget | Arch Support | Responsibility |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **`web`** | Node 22 LTS (Next.js App Router) | `3000` | 512 MB | amd64 / arm64 | Agency UI, Client Portal, Better Auth, API Routes |
| **`workers`** | Node 22 LTS + `squirrel` CLI binary | internal | 1.0 GB | amd64 / arm64 | BullMQ workers (`crawl`, `sync`, `serp`, `content`, `report`) |
| **`postgres`** | `postgres:16-alpine` | `5432` | 512 MB–1 GB | amd64 / arm64 | Primary multi-tenant DB (RLS) + Global API Cache |
| **`redis`** | `redis:7-alpine` | `6379` | 128 MB | amd64 / arm64 | BullMQ job queues, rate-limit counters, short-lived locks |
| **`crawl4ai`** | `unclecode/crawl4ai:latest` | `11235` | 1.5 GB (`--shm-size=1g`) | amd64 / arm64 | JS-rendered competitor page scraping -> clean Markdown + metadata |
| **`openserp`** | `karust/openserp:latest` | `7000` | 512 MB–1 GB | amd64 / arm64 | Self-hosted Chromium SERP engine + `/extract/batch` Markdown reader |
| **`caddy`** *(or Cloudflare Tunnel)* | `caddy:2-alpine` | `80 / 443` | 64 MB | amd64 / arm64 | Automatic TLS termination & reverse proxy to `web:3000` |

### Sidecar Network Security Rules
- Only `caddy` (ports `80`/`443`) is exposed to the public internet.
- `postgres`, `redis`, `crawl4ai`, and `openserp` MUST bind exclusively to the internal Docker bridge network (`seo_internal`).
- `crawl4ai` requires `CRAWL4AI_API_TOKEN` passed as `Authorization: Bearer <token>` on every endpoint except `/health`.
- `workers` installs the standalone `squirrel` CLI binary inside its Dockerfile so `crawl-worker` executes local site audits via child-process spawning with `--format json` and zero cloud fees.

---

## 3. The 3-Step Cost-First Data Waterfall (`/packages/providers`)

Every SEO data request flows through `/packages/providers/waterfall.ts`. No feature code may call external paid APIs directly.

### Execution Order
1. **Tier 1 — PostgreSQL Global Shared Cache ($0):**
   - Hash normalized keys:
     - Keyword lookups: `sha256(lowercase(trim(keyword)) + ":" + country + ":" + lang)`
     - Domain lookups: `sha256(normalized_root_domain + ":" + country)`
     - SERP snapshots: `sha256(query + ":" + country + ":" + device + ":" + depth)`
   - If a record exists and `expires_at > NOW()`, return immediately (unless `agency_super_admin` explicitly sets `forceRefresh: true`).
   - Log `cache_hit = true`, `estimated_cost_micro_usd = 0` in `api_usage_ledger`.
2. **Tier 2 — Free First-Party & Self-Hosted Engines ($0):**
   - Exhaust local/free sources before touching paid credits (see routing matrix below).
3. **Tier 3 — Budget-Gated Pay-As-You-Go APIs:**
   - **Pre-Flight Checks (Mandatory):**
     1. Assert caller role is `agency_super_admin` or `agency_analyst` (hard reject Client roles).
     2. Query `SUM(estimated_cost_micro_usd)` for `organization_id` in current calendar month; abort with `BudgetExceededError` (HTTP `402`) if `spent + estimated_call_cost > organization.monthly_api_budget_cents * 10000`.
     3. Check `DATAFORSEO_ENV` (`sandbox` routes to `https://sandbox.dataforseo.com`; `live` routes to `https://api.dataforseo.com`).
   - Dispatch request -> validate response with Zod -> upsert into Global Shared Cache -> write immutable row to `api_usage_ledger`.

### Capability-to-Provider Routing Matrix

| Capability | Primary ($0 Tier) | Secondary / Deep Paid Tier | Global Cache TTL | Cost Guardrail |
| :--- | :--- | :--- | :---: | :--- |
| **Technical & GEO Site Audit** | `SquirrelScan` CLI (local) + PageSpeed Insights API | None needed | Per crawl run | Max concurrency = 1 crawl per worker to cap RAM |
| **Domain Authority & History** | `OpenPageRank API` (`/v1/domains/bulk`, up to 100 domains/call) | `DataForSEO Backlinks Summary` (on-demand only) | **30 days** | **Static IPv4 Lock:** Must execute only from VPS `workers` IP; batch all client + competitor domains into 1 monthly call |
| **Backlinks & Referring Domains** | `Bing Webmaster API` + `GSC Links` | `DataForSEO Backlinks API` (competitor link gap) | **30 days** | Agency analyst manual trigger only |
| **Daily Client Keyword Ranks** | `Google Search Console API` (`searchAnalytics.query`) | None (daily tracking is $0 via GSC) | Nightly sync | Store daily `(query, page)` rows in Postgres |
| **Weekly Priority SERP Checks** | `OpenSERP` (`http://openserp:7000/google/search`) with circuit breaker | Fallback: `DataForSEO SERP Standard Queue` ($0.60/1k) or `Serper.dev` | **7 days** | **Depth Cap:** Default `depth = 20` (Top 2 pages). `depth = 100` permitted on onboarding only. Never use DataForSEO Live mode for scheduled batches |
| **Keyword Volume & Competitor Gap** | `Bing Keyword API` + `GSC` | `DataForSEO Labs` (`domain_intersection`, `ranked_keywords`, `keyword_suggestions`) | **30 days** | Global cross-tenant cache; batch up to 100 tasks per Standard POST |
| **On-Page Competitor Scraping** | `OpenSERP` (`/extract/batch`) + `Crawl4AI` (`POST /crawl`) | None needed | **14 days** | Block heavy images/fonts via Crawl4AI hooks to keep RAM low |

---

## 4. Auth, Multi-Tenant Isolation & Security Architecture

### Better Auth + Drizzle Configuration
- Auth runs inside `/apps/web` using `better-auth`, `@better-auth/drizzle-adapter` (`provider: "pg"`), and the `organization` plugin.
- Enable `advanced: { database: { joins: true } }` in Better Auth config to accelerate `/get-session` and `/get-full-organization` lookups.
- Map Better Auth organization roles strictly to: `agency_super_admin`, `agency_analyst`, `client_admin`, `client_viewer`.

### PostgreSQL Row-Level Security (RLS) Execution Pattern
- Use **two PostgreSQL roles**:
  1. `seo_migrator` (owner role used ONLY by Drizzle Kit migrations and worker system maintenance).
  2. `seo_app_user` (restricted runtime role used by `/apps/web` and tenant-scoped queries; `NOBYPASSRLS`).
- Every authenticated web request wraps its DB queries in a helper `withTenantContext({ orgId, role, userId }, async (tx) => { ... })`:
  1. Begins a PostgreSQL transaction.
  2. Executes `SELECT set_config('app.current_org_id', $1, true)` and `SELECT set_config('app.current_role', $2, true)` (`is_local = true` so settings automatically clear when the connection returns to the pool).
  3. Runs Drizzle queries. Postgres RLS policies automatically restrict all Zone A tables (`projects`, `audit_runs`, `gsc_daily_metrics`, `tracked_keywords`, `rank_history`, `client_reports`) to `organization_id = current_setting('app.current_org_id')::uuid` unless `app.current_role = 'agency_super_admin'`.
- Zone B tables (`global_keyword_cache`, `global_domain_cache`, `global_serp_cache`, `global_page_scrape_cache`) sit outside tenant RLS so cached API results are safely shared across organizations without leaking client metadata.

### Credential Encryption
- Client OAuth refresh tokens (Google Search Console, GA4, Bing Webmaster) are stored in `project_integrations` encrypted at rest using **AES-256-GCM** with a 32-byte server master key (`ENCRYPTION_MASTER_KEY`). Never log decrypted tokens or return them to any client component.

---

## 5. Async Worker Queues & Schedules (`/apps/workers`)

All background compute runs in a dedicated BullMQ worker process backed by Redis 7:

1. **`crawl-queue` (Concurrency: 1):**
   - Spawns `squirrel audit https://<domain> --format json --output <tmp>` (incremental caching enabled where supported).
   - Parses JSON output (370+ rule findings, category scores, JSON-LD entity map, GEO/llms.txt checks), inserts into `audit_runs` and `audit_issues`, computes `new_issues_count` and `fixed_issues_count` against the previous `audit_run`, and fetches PageSpeed Insights CWV for the homepage + top 5 GSC landing pages.
2. **`sync-queue` (Concurrency: 2, Cron-Scheduled):**
   - **Nightly (02:00 UTC):** Pulls trailing 3 days of GSC Search Analytics (handling Google's 2–3 day data lag via idempotent upserts), GA4 organic metrics, and Bing Webmaster stats for all active projects.
   - **Monthly (1st of month, 03:00 UTC):** Collects all distinct client + competitor domains across all projects, chunks into groups of 100, and calls OpenPageRank `/v1/domains/bulk` with `include_history: true`.
3. **`serp-queue` (Concurrency: 2, Weekly Cron + On-Demand):**
   - Groups active `tracked_keywords` by `(country, device, track_frequency)`.
   - Attempts `OpenSERP` first with strict rate-limiting (e.g., max 1 request / 4 seconds, circuit breaker trips after 3 consecutive CAPTCHA/429 responses).
   - On circuit-breaker trip or high-priority batch, dispatches to **DataForSEO Standard Queue** (batch POST -> delayed poll job after 5 minutes) or **Serper.dev**.
4. **`content-queue` (Concurrency: 1, On-Demand):**
   - Fetches Top 10 URLs for a target keyword -> dispatches batch scrape to `Crawl4AI` (`POST http://crawl4ai:11235/crawl`, blocking images/fonts) -> extracts headings, word count, schema, and clean Markdown -> invokes AI Content Brief skill.
5. **`report-queue` (Concurrency: 1, On-Demand):**
   - Compiles 30-day SQL aggregates (GSC deltas, cannibalization count, SquirrelScan diff, rank movers, GEO score) -> invokes Quality LLM skill -> renders clean white-label HTML template -> converts to PDF via headless Chromium (Playwright/Puppeteer) -> stores PDF on local Docker volume (`/data/reports/<org_id>/<report_id>.pdf`) -> creates `client_reports` record (`published_to_client = false` by default).

---

## 6. AI Model Router, Imported Skills & Read-Only MCP

### Unified Gemini / Claude Router (`/packages/ai`)
Built on **Vercel AI SDK** (`ai`, `@ai-sdk/google`, `@ai-sdk/anthropic`) with structured Zod outputs (`generateObject` / `generateText`):

- **Fast Tier (`AI_MODEL_FAST`):** Defaults to **Gemini Flash** (e.g., `gemini-2.5-flash` or latest Flash ID via env). Used for bulk audit issue clustering, keyword intent classification, entity extraction from Crawl4AI Markdown, and schema generation.
- **Quality Tier (`AI_MODEL_QUALITY`):** Defaults to **Claude Sonnet** or **Gemini Pro** (configurable via `AI_PROVIDER_QUALITY` + `AI_MODEL_QUALITY`). Used for monthly executive client narratives, strategic competitor gap analyses, and CORE-EEAT content briefs.
- Every LLM call automatically logs `prompt_tokens`, `completion_tokens`, model ID, and estimated micro-USD cost to `api_usage_ledger`.

### Imported Agent Skills Security & Structure (`/packages/ai/skills/`)
Skills are version-controlled pure Markdown files (`SKILL.md`) with YAML frontmatter defining required input schemas and output Zod validators—adapted from open-source frameworks (`aaron-marketing-skills`, `coreyhaines31/marketingskills`, `geo-seo-claude` rubrics).

- **Strict Skill Security Invariant:** Import ONLY pure Markdown instructions, rubrics, and scoring formulas. NEVER execute third-party bash installers, Python hooks, or scripts that access host credentials.
- **V1 Core Skills Registry:**
  1. `technical-fix-prioritizer.skill.md` — Converts raw SquirrelScan findings into impact-vs-effort engineering tickets.
  2. `geo-citability-audit.skill.md` — Scores AI search readiness (entity clarity, `llms.txt`, structured answers, citation signals) from SquirrelScan + Crawl4AI data.
  3. `competitor-gap-brief.skill.md` — Synthesizes Top-10 Crawl4AI competitor structures + DataForSEO keyword gaps into a CORE-EEAT content brief.
  4. `executive-monthly-report.skill.md` — Translates 30-day KPI deltas into a concise, jargon-free client narrative.

### Internal Read-Only MCP Server (`/packages/mcp`)
Exposes tenant-scoped, read-only tools backed strictly by PostgreSQL (zero live paid API triggers) so agency analysts can query project intelligence from Antigravity, Claude Desktop, or Gemini CLI:
- `get_project_overview(project_id)` — Latest health score, GSC 28d vs prior 28d, OpenPageRank, active competitors.
- `get_audit_diff(project_id)` — Latest SquirrelScan run vs. previous run (new/fixed/critical issues + GEO checks).
- `get_gsc_cannibalization(project_id)` — Top cannibalized queries and competing URLs from the Postgres SQL view.
- `get_declining_pages(project_id)` — Pages with largest click/position drops over 28 days.
- `get_cached_keyword_gaps(project_id)` — Previously fetched competitor gaps and content briefs.

---

## 7. Environment Variables Contract (`.env.example`)

```bash
# Core Runtime
NODE_ENV=development
APP_URL=http://localhost:3000
ENCRYPTION_MASTER_KEY= # 64-char hex (32 bytes) for AES-256-GCM OAuth token encryption

# Self-Hosted Postgres & Redis (NO Supabase)
DATABASE_URL=postgresql://seo_app_user:changeme@postgres:5432/seo_platform
DATABASE_MIGRATION_URL=postgresql://seo_migrator:changeme@postgres:5432/seo_platform
REDIS_URL=redis://redis:6379

# Better Auth
BETTER_AUTH_SECRET= # 32+ char random secret
BETTER_AUTH_URL=http://localhost:3000

# Sidecar Engines (Internal Docker Network)
CRAWL4AI_BASE_URL=http://crawl4ai:11235
CRAWL4AI_API_TOKEN= # Required Bearer token
OPENSERP_BASE_URL=http://openserp:7000
OPENSERP_ENABLED=true

# Free First-Party & Open APIs
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
PAGESPEED_API_KEY=
BING_WEBMASTER_CLIENT_ID=
BING_WEBMASTER_CLIENT_SECRET=
OPENPAGERANK_API_KEY= # Bound to VPS static IPv4 on free tier

# Pay-As-You-Go Providers (Sandbox by Default!)
DATAFORSEO_ENV=sandbox # MUST be "sandbox" in dev/test; switch to "live" only in prod
DATAFORSEO_LOGIN=
DATAFORSEO_PASSWORD=
SERPER_API_KEY= # Optional fallback SERP provider

# AI Router (Gemini + Claude via Vercel AI SDK)
GOOGLE_GENERATIVE_AI_API_KEY=
ANTHROPIC_API_KEY=
AI_PROVIDER_FAST=google
AI_MODEL_FAST=gemini-2.5-flash
AI_PROVIDER_QUALITY=anthropic # or "google"
AI_MODEL_QUALITY=claude-sonnet-4-5 # configurable without code changes
```
