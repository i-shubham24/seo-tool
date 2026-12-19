# 10 — V2 Upscale Roadmap: Phase 2D (Whole-Site Template CWV & Search/AI Bot Log Analyzer)

> **Milestone 10 Spec** — Adds Unlighthouse-style multi-template Core Web Vitals scanning and Screaming Frog/GoAccess-style Search + AI bot crawl-budget log analysis at **$0 cost** with strict RLS & privacy safety (no visitor IPs stored).

---

## 1. Architecture & Safety Rules

1. **Whole-Site Template CWV Scanner (`sitemap-cwv.ts`):**
   - Discovers distinct template routes from `/sitemap.xml` / `/sitemap_index.xml` (SSRF-validated via `validateHttpTargetUrl()`), capped at up to 10 URLs per run.
   - Runs concurrency-bounded `fetchPageSpeedInsights()` checks (supporting `MOCK_FREE_PROVIDERS=true` deterministic fixtures) and logs `$0` (`provider = 'cwv_scanner'`, `queue_mode = 'local'`) in `api_usage_ledger`.
2. **Search & AI Bot Log Analyzer (`log-analyzer.ts`):**
   - Parses Nginx/Apache Common & Combined logs as well as Caddy JSON logs in memory (max 500 KB / 10,000 lines).
   - Never stores client visitor IP addresses or raw User-Agent strings with PII in PostgreSQL; persists ONLY aggregate bot counts (`Googlebot`, `Bingbot`, `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`), status-code distributions, wasted crawl budget %, and top crawled/wasted paths.
3. **AI Skill (`crawl-budget-surgeon.skill.md`):**
   - Combines latest bot crawl-budget waste + multi-template LCP/INP/CLS metrics into actionable `robots.txt` / redirect / rendering optimization steps.

---

## 2. Database Schema (`0006_cwv_and_bot_logs.sql`)

- Extends `api_usage_ledger` provider allowlist with `'cwv_scanner'` and `'log_analyzer'`.
- Adds Zone A RLS-enabled tables:
  - `bulk_cwv_snapshots` (`SELECT` via `app_can_read_project(organization_id, project_id)`, agency write only).
  - `bot_log_analyses` (`SELECT` via `app_can_read_project(organization_id, project_id)`, agency write only).

---

## 3. Verification Gate

1. `pnpm --filter @seo/db migrate` applies `0006_cwv_and_bot_logs.sql`; `@seo/db test:rls` verifies `bulk_cwv_snapshots` and `bot_log_analyses` client read-only + write blocks + cross-org isolation.
2. `@seo/providers` unit tests verify sitemap XML URL parsing + template grouping, Nginx/Caddy JSON bot log parsing, IP non-retention, and wasted-budget calculation.
3. `@seo/ai` unit tests verify `crawl-budget-surgeon.skill.md` frontmatter and Zod output validation.
4. `@seo/web` passes `typecheck`, `next build`, `test:rbac`, and live smoke verification across `/api/agency/projects/[id]/cwv-logs`, `/agency/projects/[id]/health`, and `/portal/projects/[id]/health`.
