# 21 — Claude SEO Skills Pack, Cybersecurity Power-Up & Autonomous PR Engine

> **Status:** Approved Spec — Milestone Execution  
> **Builds Upon:** `docs/19_SECURITY_SUITE_SPEC_AND_ROADMAP.md`, `docs/20_SELF_IMPROVING_ENGINE_SPEC.md`

---

## 1. Pack 1 — `claude-seo` & `marketingskills` Pack (`tier: quality` Claude + Deterministic Guard)
1. **`seo-decay-refresh.skill.md` (`tier: quality`):** Audits declining GSC URLs + `seo_outcome_ledger` history to prescribe concrete section rewrites, FAQ/entity blocks, and internal anchor targets.
2. **`seo-stage-strategist.skill.md` (`tier: quality`):** Stage-aware router (`week0_foundation` vs `month3_growth`) prioritizing technical/indexing basics first on early domains and CTR/decay/authority plays on established sites.
3. **`seo-local-international.skill.md` (`tier: quality`):** Evaluates LocalBusiness JSON-LD completeness, NAP consistency hints, `hreflang` symmetry, and regional SEO targeting.
4. **Deterministic SEO Guardrails (`packages/providers/src/audit/seo-guard.ts`):** Pure TypeScript validator scanning HTML/JSX/config/robots/redirects to catch `noindex` leaks, `Disallow: /`, canonical removals, and self-redirect loops before deploy.

---

## 2. Pack 2 — Cybersecurity Power-Up (`$0` / Gemini-Only)
1. **Live Strict CSP Policy Builder (`packages/providers/src/security/csp-builder.ts`):** Inspects HTML `<script>`, `<link>`, `<img>`, `<iframe>`, and `<form>` origins on the target site and generates copy-ready strict policies for Cloudflare Transform Rules, Nginx, Express `helmet()`, and Next.js `headers()`.
2. **Dockerfile / Compose / IaC Hardening Rules (`code-scanner.ts`):** Detects unpinned `:latest` base images, containers running without non-root `USER`, secret `ARG`/`ENV` baking, `privileged: true`, and exposed database ports (`5432`/`6379`/`27017` mapped on `0.0.0.0`).
3. **Deleted Git History Secrets Scanner (`apps/workers/src/workers/security-worker.ts`):** Runs bounded `git log -n 25 -p` / **Gitleaks** in synced repo directories to catch credentials that were committed and later deleted.
4. **Nightly Zero-Reclone Security Watchdog (`04:30 UTC`):** Re-evaluates cached lockfile advisories, flags SSL expirations (`< 14 days`), and logs anomalies cleanly into `platform_incidents`.

---

## 3. Pack 3 — Autonomous Self-Learning PR & Pre-Persist Critic
1. **Proactive Gemini Pre-Persist Critic (`security-worker.ts`):** Runs `security-fp-critic` on newly triggered static warnings/mediums when no historical feedback exists, logging high-confidence false alarms to `security_rule_feedback`.
2. **Verified Branch + Test + GitHub PR Executor (`evolve-worker.ts`):** When a target repository + GitHub token are explicitly supplied with `createPr: true`, writes regression tests/patches on `evolve/<id>`, runs workspace tests (`npm test`), pushes securely, and opens a GitHub Pull Request via REST API, saving `prUrl` & `prNumber` to `evolve_proposals`.
3. **Golden Skill Benchmark Datasets (`eval-harness.ts`):** Deterministic + mocked eval suites benchmarking SEO & Security skills before promotion.
4. **SEO Outcome Win-Rate Calibration (`apps/web/src/lib/evolve-server.ts`):** Aggregates win rates per `changeCategory` from `seo_outcome_ledger` so Action Plan prioritization learns from measured organic results.
