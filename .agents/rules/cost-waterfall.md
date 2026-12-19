---
trigger: model_decision
description: Rules enforcing the 3-step Cost-First Data Waterfall, Sandbox-by-default DataForSEO config, Standard Queue over Live mode, depth capping, and api_usage_ledger logging.
---

# Cost-First Data Waterfall Rules

Every SEO data request in `/packages/providers/` and `/apps/workers/` MUST follow this strict 3-step waterfall:

1. **Step 1 — PostgreSQL Global Cache ($0):**
   - Always check the PostgreSQL Global Cache first (14–30 day TTL depending on endpoint).
   - Return immediately on a valid cache hit. Never bypass cache unless an `agency_super_admin` explicitly triggers a `force_refresh`.

2. **Step 2 — Free First-Party / Open Providers ($0):**
   - If cache misses, check free/open sources before any paid provider:
     - Google Search Console (GSC) API
     - Google Analytics 4 (GA4) API
     - Bing Webmaster API
     - OpenPageRank API
     - Google PageSpeed Insights API
     - Local `SEOnaut` crawl database

3. **Step 3 — Paid Pay-As-You-Go Providers (Gated):**
   - Before dispatching to `DataForSEO` or `Serper.dev`, the server MUST:
     1. Verify the caller's role is `agency_super_admin` or `agency_analyst` (or an authorized scheduled agency worker). Client roles (`client_admin`, `client_viewer`) have a **HARD $0 paid API allowance** and must be rejected on the server.
     2. Check `api_usage_ledger` to confirm the monthly budget cap has not been exceeded.
     3. Log the estimated/actual cost and metadata to `api_usage_ledger` on every paid dispatch.

4. **DataForSEO Guardrails:**
   - `DATAFORSEO_ENV=sandbox` MUST be the default for all development, testing, and CI environments.
   - **Never** use DataForSEO Live mode for bulk or scheduled jobs; always use **Standard Queue** (post/get task pattern) or Labs endpoints with explicit depth capping (e.g., max SERP depth / result limits) validated via Zod.
