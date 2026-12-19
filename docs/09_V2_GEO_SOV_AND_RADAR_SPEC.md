# 09 — V2 Upscale Roadmap: Phase 2C (Off-Site AI Visibility / GEO Share-of-Voice & Competitor Change Radar)

> **Milestone 9 Spec** — Replaces dedicated GEO monitors (Peec AI / Otterly.AI / Profound, $95–$495/mo) and competitor page monitors (Visualping / ChangeDetection) inside our unified RLS-isolated platform.

---

## 1. Core Capabilities

1. **Off-Site AI Visibility & GEO Share-of-Voice (`geo_prompt_monitors`, `geo_prompt_runs`):**
   - Agencies define recurring buyer-intent prompts per project across engines (`google_aio`, `gemini`, `claude`).
   - Each run checks brand presence, cited URLs, competitor domain mentions, and brand sentiment, tracking **Share-of-Voice %** over time.
   - Read-only clients (`client_admin`, `client_viewer`) see pre-synced Share-of-Voice KPIs inside `/portal/projects/[id]` (enforced via PostgreSQL RLS, HARD `$0` live spend cap).
2. **Competitor Change Radar (`competitor_page_watches`, `competitor_page_snapshots`):**
   - SSRF-guarded page watcher computing SHA-256 normalized text hashes, `<title>`, `<h1>`, and word-count diffs across competitor pricing, service, and comparison pages.
   - Includes HMAC-authenticated `/api/webhooks/changedetection` endpoint for optional `dgtlmoon/changedetection.io` Docker sidecar triggers.
   - Strictly agency-scoped (`SELECT` and write blocked for `client_admin`/`client_viewer` via PostgreSQL RLS).
3. **AI Strategist (`geo-sov-strategist.skill.md`):**
   - Synthesizes Share-of-Voice gaps + detected competitor page shifts into concrete answer-engine citation plays.

---

## 2. Database Schema (`0005_geo_sov_and_radar.sql`)

- Extends `api_usage_ledger` provider CHECK constraint with `'geo_monitor'` and `'change_radar'`.
- Creates Zone A RLS-enabled tables:
  - `geo_prompt_monitors` & `geo_prompt_runs` (`SELECT` via `app_can_read_project(organization_id, project_id)`, agency write only).
  - `competitor_page_watches` & `competitor_page_snapshots` (strictly agency-only RLS: `app_is_agency_super_admin() OR (app_current_role() = 'agency_analyst' AND organization_id = app_current_org_id())`).

---

## 3. Verification Gate

1. `pnpm --filter @seo/db migrate` + `@seo/db test:rls` verifies client read-only access on `geo_prompt_runs`, 0-row isolation on `competitor_page_watches`, and cross-org isolation.
2. `@seo/providers` unit tests verify GEO brand/competitor/citation extraction, SSRF URL blocking on watch URLs, SHA-256 diff detection, and client `ForbiddenRoleError`.
3. `@seo/ai` unit tests verify `geo-sov-strategist.skill.md` loading and Zod schema output.
4. `@seo/web` passes `typecheck`, `next build`, `test:rbac` (`401`/`403` on `/api/agency/projects/[id]/geo`), plus live smoke tests of `/agency/projects/[id]/geo` and `/portal/projects/[id]`.
