# 11 — V2 Upscale Roadmap: Phase 2E (Agency Growth Skills Pack, MCP V2 & White-Label Portal/Webhook 2.0)

> **Milestone 11 Spec** — Completes the full-stack Semrush/Ahrefs/Surfer/AgencyAnalytics parity upgrade with Schema JSON-LD Generation, Internal Link Optimization, Programmatic SEO Blueprints, Read-Only MCP V2 cross-module access, and White-Label Portal Custom CNAME / Alert Webhook configuration.

---

## 1. Growth Skills Pack (`/packages/ai`)

All three skills are pure Markdown (`tier: fast`), Zod-validated, prompt-injection wrapped, and budget-checked:
1. **`schema-jsonld-architect.skill.md`**: Generates valid JSON-LD (`Organization`, `LocalBusiness`, `FAQPage`, `Article`, `Service`) grounded in project domain and page URLs.
2. **`internal-link-optimizer.skill.md`**: Maps GSC top-performing pages and orphan/cannibalized URLs into exact source → target internal anchor recommendations (`$0` external API cost).
3. **`programmatic-seo-blueprint.skill.md`**: Designs structured `[service] in [location]` / `[tool] vs [alternative]` matrices with uniqueness gates and anti-cannibalization rules.

---

## 2. Database Additions (`0007_growth_and_notifications.sql`)

1. **`growth_playbook_artifacts` (Zone A, PostgreSQL RLS):**
   - Stores generated Growth Skill outputs (`artifact_type IN ('schema_jsonld', 'internal_links', 'programmatic_seo')`) per project (`SELECT` via `app_can_read_project(organization_id, project_id)`, agency write only).
2. **`organization_alert_settings` (Strictly Agency-Only RLS):**
   - Stores `custom_portal_domain`, SSRF-validated `digest_webhook_url`, `digest_email_to`, `notify_on_report_publish`, and `notify_on_critical_regression`.
   - `SELECT` allowed only for `agency_super_admin` or same-org `agency_analyst`; mutations (`INSERT`/`UPDATE`/`DELETE`) restricted strictly to `agency_super_admin` (`0` rows visible to clients).

---

## 3. Read-Only MCP V2 & White-Label Delivery

- **`/packages/mcp`:** Adds `get_v2_growth_snapshot` read-only tool running strictly inside `BEGIN READ ONLY` + `seo_app_user` RLS, exposing `keyword_clusters`, `geo_prompt_runs`, `bulk_cwv_snapshots`, and `bot_log_analyses` counts/summaries safely.
- **Publish Webhook Dispatch:** When `publishedToClient` switches `true` on `PATCH /api/agency/projects/[id]/reports/[reportId]`, if `organization_alert_settings.digest_webhook_url` is configured and `notify_on_report_publish = true`, dispatches a clean SSRF-validated JSON notification (without leaking internal credentials).

---

## 4. Verification Gate

1. `pnpm --filter @seo/db migrate` applies `0007_growth_and_notifications.sql`; `@seo/db test:rls` verifies `organization_alert_settings` and `growth_playbook_artifacts` RLS isolation.
2. `@seo/ai` tests verify all 3 new Growth Skills (`schema-jsonld-architect`, `internal-link-optimizer`, `programmatic-seo-blueprint`) load and validate cleanly.
3. `@seo/mcp` tests (`test` & `test:rls`) pass with `get_v2_growth_snapshot`.
4. `@seo/web` passes `typecheck`, `next build`, `test:rbac` (`403` for `agency_analyst` and clients on `/api/agency/notifications` mutations, `403` for clients on `/api/agency/projects/[id]/growth`), plus live smoke checks.
