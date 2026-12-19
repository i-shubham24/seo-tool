# 01 — Product Requirements Document (PRD)

## 1. Product Vision & Objectives
Build a self-hosted, multi-tenant **SEO & AI Visibility (GEO) Agency Platform** that replaces $400–$1,000+/month SaaS stacks (Semrush, Ahrefs, Ubersuggest) with an internal agency hub and a white-label client reporting portal.

### Core Business Targets
- **Initial Scale:** 5–10 active client organizations (1–3 website projects each; ~1,000–2,500 tracked keywords total), architected cleanly to scale to 50+ clients without rewrites.
- **Operating Cost Target:** **$0–$15/month** total infrastructure + pay-as-you-go API usage (zero idle-sleep databases, zero fixed per-seat SaaS subscriptions).
- **Quality Parity:** Match 90–95% of Semrush/Ahrefs agency workflows by combining local open-source engines (SquirrelScan, Crawl4AI, OpenSERP), free first-party APIs (GSC, GA4, Bing Webmaster, OpenPageRank, PageSpeed Insights), aggressively cached pay-as-you-go APIs (DataForSEO, Serper.dev), and Gemini/Claude Agent Skills.

---

## 2. User Personas & RBAC Matrix

Authentication and organization membership are managed via **Better Auth** (`organization` plugin) and enforced on both the server layer and PostgreSQL Row-Level Security (RLS).

| Capability / Action | `agency_super_admin` | `agency_analyst` | `client_admin` | `client_viewer` |
| :--- | :---: | :---: | :---: | :---: |
| **Tenant Scope** | All Organizations | Assigned Organizations | Own Organization Only | Assigned Project(s) Only |
| **Manage API Keys & Monthly Spend Caps** | Yes | No | No | No |
| **Create / Archive Client Orgs & Projects** | Yes | No | No | No |
| **Connect OAuth (GSC / GA4 / Bing)** | Yes | Yes | No | No |
| **Trigger Technical Site Audits (SquirrelScan)** | Yes | Yes | No | No |
| **Trigger Paid API Calls (DataForSEO / Serper)** | Yes (Force Refresh allowed) | Yes (Within Org Budget) | **BLOCKED ($0 cap)** | **BLOCKED ($0 cap)** |
| **Run Keyword Gap & Content Briefs** | Yes | Yes | No | No |
| **Run AI Skills & Draft Monthly Reports** | Yes | Yes | No | No |
| **Publish / Unpublish Client Reports** | Yes | Yes | No | No |
| **View Live Project Progress Dashboards** | Yes | Yes | Yes (Cached/Synced Only) | Yes (Cached/Synced Only) |
| **Download Published PDF Progress Reports** | Yes | Yes | Yes | Yes |
| **Invite Read-Only Team Members** | Yes (Any Role) | No | Yes (`client_viewer` only) | No |

> **Hard Security & Cost Rule:** Client roles (`client_admin`, `client_viewer`) MUST NEVER be able to invoke live external APIs, trigger crawls, or execute ad-hoc LLM calls. Every client dashboard query reads strictly from pre-synced PostgreSQL tables and published snapshots.

---

## 3. Feature Scope: V1 MVP vs. V2 Backlog

Antigravity must strictly implement **V1 MVP** first and avoid introducing V2 scope until all V1 milestones pass verification.

### V1 MVP (Build Now)
1. **Multi-Tenant Auth, RBAC & White-Label Shell**
   - Email/password + org-scoped invite links via Better Auth.
   - Agency Workspace (project switcher, global cost ledger widget, queue status) vs. simplified Client Portal (agency logo, custom primary hex color, clean read-only navigation).
2. **Free First-Party & Authority Sync (Zero Paid API Cost)**
   - **Google Search Console (GSC):** Nightly sync of `query`, `page`, `clicks`, `impressions`, `ctr`, `avg_position` into PostgreSQL.
   - **GA4:** Nightly sync of organic sessions, engaged sessions, and key conversions.
   - **Bing Webmaster Tools:** Sync of referring domains/backlink counts and Bing keyword stats.
   - **OpenPageRank API:** Monthly bulk fetch (up to 100 domains/call) for client + competitor 0–10 authority scores and historical trendlines.
   - **PageSpeed Insights API:** Automated lab + CrUX Core Web Vitals snapshots on primary templates.
3. **Technical Site Audits & GEO/Agent Readiness (`SquirrelScan`)**
   - Full-site crawls executing 370+ rules across SEO, performance, security, accessibility, JSON-LD entity graph, and AI-agent readiness (`llms.txt`, `AGENTS.md`, AI crawler access, Markdown responses).
   - Health score calculation (0–100), categorized issue explorer (Critical / Warning / Info), and **crawl-to-crawl regression diffing** (New Issues vs. Fixed Issues).
4. **Zero-Cost PostgreSQL Intelligence Views**
   - **Keyword Cannibalization Detector:** SQL view over 30-day GSC history flagging queries where 2+ distinct URLs split significant impressions.
   - **Content Decay / Declining Pages Alert:** SQL view comparing trailing 28 days vs. previous 28 days for pages losing clicks or slipping off Page 1.
   - **Internal Link & Orphan Page Summary:** Parsed directly from SquirrelScan crawl graphs.
5. **Cost-First Keyword, Rank Tracking & Competitor Gap Engine**
   - **Daily Free Rankings:** Derived from synced GSC average positions for verified client domains.
   - **Scheduled Priority Rank Checks:** Weekly checks for priority target keywords capped at **Top 20 depth** (Top 100 allowed only on Day-1 onboarding), routed through `OpenSERP` with fallback to `DataForSEO Standard Queue` or `Serper.dev`.
   - **Competitor Keyword & Backlink Gap:** Powered by `DataForSEO Labs` & `Backlinks` endpoints, gated by a **14-to-30-day Global Cross-Tenant Cache** and per-org monthly spend caps.
6. **On-Page Content Optimizer & Competitor Teardown (`Crawl4AI` + `OpenSERP`)**
   - Given a target keyword, fetch Top 10 organic results via `OpenSERP` (or cached SERP), scrape clean Markdown + headings + schema via `Crawl4AI`, and run a Gemini/Claude skill to generate a structured **Content Brief & CORE-EEAT Gap Score**.
7. **AI Skills Engine, Read-Only MCP & White-Label PDF Reports**
   - Unified Gemini + Claude router via Vercel AI SDK.
   - Imported pure-Markdown Agent Skills (`SKILL.md` templates) for technical fix prioritization, GEO citability scoring, competitor gap summaries, and monthly executive reports.
   - Internal read-only MCP server exposing PostgreSQL project metrics to AI workflows.
   - One-click generation of branded HTML-to-PDF monthly client progress reports with `draft` -> `published` approval toggle.

### V2 Backlog (Explicitly Deferred — Do Not Implement in V1)
- Custom per-client CNAME white-label domains (e.g., `reports.clientdomain.com`).
- `dgtlmoon/changedetection.io` sidecar for competitor pricing/landing-page diff webhooks.
- `Umami` self-hosted analytics sidecar & `GoAccess` server log crawl-budget analyzer.
- Paid Ads / PPC audit module & SEO-vs-Ads cannibalization tracker.
- Automated `IndexNow` / Google Indexing API submission queues.
- Automated email digest scheduling (V1 supports manual PDF download + portal publishing).

---

## 4. Core End-to-End User Flows & Acceptance Criteria

### Flow A: Client & Project Onboarding ($0 Spend)
1. `agency_super_admin` creates a new Organization (name, logo, monthly API budget cap in USD cents, e.g., `500` = $5.00/mo).
2. Admin adds a Website Project (domain, target country/language, up to 5 competitor domains).
3. Admin connects GSC, GA4, and Bing Webmaster OAuth credentials (encrypted at rest).
4. System queues initial free jobs: `sync-gsc-backfill` (90 days), `sync-openpagerank`, `run-squirrelscan-audit`.
- **Acceptance Criteria:** Within 15 minutes, the project dashboard displays 90-day GSC traffic, cannibalization flags, OpenPageRank vs. competitors, and a full SquirrelScan health score with `$0.00` recorded in `api_usage_ledger`.

### Flow B: Analyst Competitor Gap & Content Brief (Waterfall Enforced)
1. `agency_analyst` opens a project and requests a Competitor Keyword Gap against Competitor X.
2. Backend checks `global_domain_cache` and `global_keyword_cache`.
   - *Cache Hit (<30 days old):* Returns immediately; logs `cache_hit: true`, `estimated_cost_micro_usd: 0`.
   - *Cache Miss:* Verifies org remaining monthly budget -> dispatches DataForSEO Labs (Sandbox in dev, live in prod) -> stores normalized response in global cache -> logs exact micro-USD cost.
3. Analyst selects a high-opportunity keyword and clicks **Generate Content Brief**.
4. `content-queue` fetches Top 10 URLs via `OpenSERP`, scrapes clean structure via `Crawl4AI`, runs the `competitor-gap-brief` skill via Gemini/Claude, and saves the brief.
- **Acceptance Criteria:** Re-running the same competitor lookup from a different client project hits the global cache and costs `$0`. Exceeding the org's monthly budget cap returns HTTP `402 Payment Required` (budget cap reached) without calling DataForSEO.

### Flow C: Monthly Progress Report & Client Portal Review
1. At month-end, `agency_analyst` clicks **Generate Monthly Report** for Project A.
2. `report-worker` aggregates 30-day deltas (GSC clicks/impressions, Site Health Score diff, Fixed vs. New issues, OpenPageRank delta, Top keyword movers, GEO score) and calls the `executive-monthly-report` skill (Claude/Gemini quality model).
3. Analyst reviews/edits the AI executive summary and toggles `published_to_client = true`.
4. `client_viewer` logs into the portal, sees only Project A's metrics and published reports, and downloads the white-label PDF.
- **Acceptance Criteria:** Attempting to query Project B's ID or calling any `/api/agency/*` endpoint with a `client_viewer` or `client_admin` session returns `403 Forbidden` (API layer) and `0 rows` (PostgreSQL RLS layer).

---

## 5. Non-Functional Requirements
- **Zero-Sleep Reliability:** 100% self-hosted Docker Compose stack (PostgreSQL 16 + Redis 7); zero Supabase or free-tier services that pause on inactivity.
- **Multi-Arch Compatibility:** All containers and binaries must support both `linux/amd64` and `linux/arm64` (enabling deployment on Oracle Cloud Always Free Ampere A1 or a $5–$10/mo x86 VPS).
- **Development Cost Safety:** `DATAFORSEO_ENV` must default to `sandbox` across local and CI environments; live billing requires explicit opt-in (`DATAFORSEO_ENV=live`).
- **Auditability:** Every external paid API call and LLM generation must log tokens/cost to `api_usage_ledger` attributed to `(organization_id, project_id, user_id)`.
