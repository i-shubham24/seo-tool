# 20 — Self-Improving "Evolve Engine" Specification & Roadmap (SEO + Security Suites)

> **Status:** Approved Design Spec (Ready for Milestone-by-Milestone Execution)  
> **Scope:** Cross-Suite Continuous Learning, Mistake Memory, Bug Capture, Regression Synthesis & Safe PR-Gated Evolution across both `/agency` (SEO Suite) and `/security` (Security Suite).

---

## 1. Mission & Core Principle

Build a **closed-loop self-improving system** so the platform automatically gets sharper over time:
1. **Learns from Mistakes (Security):** Whenever a human marks a finding `false_positive`, `accepted_risk`, or `fixed`, or when a live/repo scan throws an edge-case error, the engine stores structured rule calibration metadata and trains a Gemini Critic / exclusion layer so identical false alarms stop repeating.
2. **Learns from Outcomes (SEO):** Every executed SEO recommendation (`action_plan_items`, title/meta updates, internal links, schema patches, speed fixes) is measured against **7 / 14 / 28-day Google Search Console delta** (`clicks`, `impressions`, `ctr`, `position`) so high-impact fix templates get promoted and weak ones get rewritten or down-weighted.
3. **Catches & Reproduces Runtime Bugs Automatically:** API 5xx failures, BullMQ worker exceptions, React hydration mismatches, and staging Playwright QA failures are captured into an immutable incident log (`platform_incidents`), deduplicated, and converted into failing Vitest / Playwright regression tests.
4. **Upgrades Existing Features & Creates Controlled PRs:** Using connected GitHub repositories + `/packages/mcp` + isolated worktrees/containers, the Evolve Engine synthesizes patches, new checks, or feature enhancements on an `evolve/...` branch, runs full verification (`tsc`, `vitest`, `next build`), and submits **verified Pull Requests** (never blind `eval()` or unverified live container hot-patching).

---

## 2. Hard Invariants (Non-Negotiable)

- **Zero Unverified Live Self-Modification:** No AI agent or background job may mutate live running containers or push directly to `main`. Every code upgrade flows through: **Branch → Regression Test → `pnpm -r typecheck` + `vitest` + `next build` → GitHub PR**.
- **Security Vendor Guardrail (`$0 Claude`):** All Security Suite learning, false-positive critique, triage, and scanner rule evolution strictly force `suite: "security"` / `forceVendor: "google"` (`SECURITY_GEMINI_API_KEYS`).
- **Auth & Tenant Isolation Guardrail:** RBAC helpers (`requireSuperAdmin()`, `requireAgencyRole()`, Better Auth sessions), PostgreSQL RLS policies, Zod schemas, and `api_usage_ledger` budget caps are **protected core paths**; PRs modifying auth/RLS/billing files always require explicit human merge approval (`autoMergeAllowed = false`).
- **Secret Masking:** All captured incident stack traces, headers, or code calibration snippets must pass through `maskSecretValue()` / credential scrubbers before DB persistence.

---

## 3. PostgreSQL Schema Additions (`0029_self_improving_engine.sql`)

All tenant-scoped tables enforce `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, and session context `app.organization_id` (`withTenantContext`). Platform-wide anonymous rule calibration lives in super-admin-gated global tables:

1. **`security_rule_feedback`** (Tenant-scoped, Super-Admin only via `app_is_agency_super_admin()`):
   - `id`, `organization_id`, `project_id`, `rule_id`, `file_pattern`, `language_ext`, `snippet_fingerprint`, `feedback_type` (`false_positive` | `confirmed` | `accepted_risk` | `rule_gap`), `reason`, `learned_suppression_regex`, `critic_confidence`, `created_by_user_id`, `created_at`.
   - Purpose: Lets `code-scanner.ts` + `live-scanner.ts` + Gemini Critic skip verified false positives and tighten precision without code redeploys.

2. **`seo_outcome_ledger`** (Tenant-scoped via `app_org_id()`):
   - `id`, `organization_id`, `project_id`, `action_item_id`, `target_url`, `change_category` (`title_meta` | `schema` | `internal_links` | `content_brief` | `cwv_tech`), `skill_name`, `prompt_version`, `baseline_clicks`, `baseline_ctr`, `baseline_position`, `day14_clicks`, `day14_ctr`, `day14_position`, `day28_clicks`, `day28_ctr`, `day28_position`, `effectiveness_score`, `measured_at`, `created_at`.
   - Purpose: Scores which SEO suggestions & AI skills produce real organic growth and calibrates future prioritization.

3. **`platform_incidents`** (Super-Admin only via `app_is_agency_super_admin()`):
   - `id`, `organization_id`, `suite` (`seo` | `security` | `platform`), `source` (`api_5xx` | `worker_exception` | `client_error` | `hydration_mismatch` | `qa_regression`), `fingerprint_hash` (dedup key), `severity`, `route_or_worker`, `masked_message`, `masked_context_json`, `occurrence_count`, `status` (`open` | `reproduced` | `pr_opened` | `resolved` | `ignored`), `first_seen_at`, `last_seen_at`.
   - Purpose: Real-time mistake & bug intake from production runtime without losing intermittent failures.

4. **`evolve_proposals`** (Super-Admin only via `app_is_agency_super_admin()`):
   - `id`, `organization_id`, `project_id` (nullable = platform core repo), `suite` (`seo` | `security`), `proposal_kind` (`bug_fix` | `fp_calibration` | `skill_tuning` | `new_check` | `feature_upgrade`), `title`, `rationale`, `incident_id`, `target_repo_url`, `branch_name`, `pr_url`, `pr_number`, `patch_summary`, `verification_status` (`pending` | `tests_passed` | `tests_failed` | `merged` | `rejected`), `tests_output_masked`, `ai_vendor`, `ai_model`, `created_at`, `updated_at`.
   - Purpose: Full audit trail of every self-generated calibration, skill update, or GitHub Pull Request.

5. **`skill_eval_runs`** (Global + Super-Admin readable):
   - `id`, `skill_name`, `suite`, `version_tag`, `dataset_count`, `pass_rate`, `avg_quality_score`, `promoted` (`boolean`), `notes`, `created_at`.
   - Purpose: Tracks prompt/skill performance over time so `/packages/ai/skills/*.skill.md` only promote when eval pass rate improves.

---

## 4. Architecture & Execution Pipeline

### Queue & Worker (`apps/workers`)
Add **`QUEUE_NAMES.EVOLVE = 'evolve-queue'`** and `evolve-worker.ts` (scheduled + on-demand, concurrency `1`):

1. **`calibrate-security-rules` (runs after feedback or nightly):**
   - Inspects recent `false_positive` / `rule_gap` entries in `security_rule_feedback`.
   - Calls Gemini (`suite: 'security'`) to distinguish real vulnerabilities vs framework idioms (e.g. React JSX template prose, Vite `fetch()`).
   - Stores scoped suppression rules in DB + runs live verification against saved positive/negative code fixtures so zero true positives are lost.

2. **`evaluate-seo-outcomes` (runs weekly alongside `sync-nightly-all`):**
   - Queries completed SEO Action Plan tasks older than 14 & 28 days (`tasks.completedAt`) paired with live `gsc_daily_metrics`.
   - Computes real CTR/clicks/position lift per recommendation type (`change_category`) and writes calibration weights into `seo_outcome_ledger`, surfaced inside `/agency/projects/[id]` Overview & Action Plan ranking.

3. **`nightly-self-audit` (runs daily at 03:30 UTC):**
   - Drains `platform_incidents` (`status = 'open'`).
   - Runs headless Playwright smoke + the 14 adversarial QA probes against configured staging targets.
   - Summarizes prioritized bugs & feature opportunities cleanly in the Super-Admin Evolve drawer.

4. **`synthesize-verified-pr` (triggered on-demand by Super Admin or configured auto-rules):**
   - Clones/updates the target repository (`securityRepoConnections` or platform repo with configured read/write GitHub PAT in encrypted store) in a dedicated clean worktree.
   - Uses Gemini (`security`) or configured SEO model (`seo`) to write:
     1. Minimal, scoped fix or enhancement,
     2. Dedicated regression test proving the fix/feature,
   - Executes `pnpm -r typecheck`, scoped `vitest`, and build check inside a sandboxed subprocess with hard timeout & memory limits.
   - If 100% pass -> pushes branch `evolve/<suite>-<short-id>` + opens a GitHub PR with diff, root-cause note, and test transcript -> records PR link in `evolve_proposals`.

---

## 5. Phased Implementation Roadmap

### Phase 1 — Mistake Memory, Incident Intake & SEO Outcome Loop (Low-Risk Foundation)
- Drizzle migration `0029_self_improving_engine.sql` + RLS + schemas.
- Wire **`security_rule_feedback` capture** directly into Findings **"False Positive"** button (`audits/[runId]` PATCH route + optional short reason) AND inject learned suppressions into `scanCodeFileEntries()` & `runLiveSecurityScan()`.
- Wire **Sanitized Runtime Incident Collector** into API route `handleApiError` + worker `failed` hooks (`platform_incidents`).
- Build **`evaluate-seo-outcomes` job** measuring 14d/28d GSC before/after lift for completed SEO tasks and surfacing an "Impact Calibration" card.
- Expose Super-Admin MCP tools (`get_platform_incidents`, `get_seo_outcomes`, `log_security_feedback`) in `/packages/mcp`.

### Phase 2 — Skill Eval Harness & Gemini False-Positive Critic
- Fixture runner (`packages/ai`) benchmarking all 16 SEO & 4 Security skills (`skill_eval_runs`) before/after prompt edits.
- Pre-persist Gemini Critic filter on `security-worker.ts` for medium/high code matches using historical `security_rule_feedback`.
- Automated regression script runner (`playwright` 14 attack scenarios against staging URLs).

### Phase 3 — Autonomous Sandbox PR Engine & Super-Admin "Evolve Lab" UI
- Sandboxed branch + test + PR generator in `evolve-worker.ts` supporting both platform self-upgrades and connected client SEO/Security repositories (requires explicit repo write PAT opted-in by Super Admin).
- Dedicated **Evolve Lab** panel (accessible exclusively to `agency_super_admin`) to review open incidents, approve/reject generated PRs, inspect SEO win-rate telemetry, and promote calibrated skill versions.
