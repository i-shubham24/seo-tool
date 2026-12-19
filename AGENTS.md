# AGENTS.md — Self-Hosted Multi-Tenant SEO Agency Platform

This file defines the non-negotiable architectural decisions and engineering invariants for this repository. All agents and contributors must adhere strictly to these rules.

---

## 1. Non-Negotiable Architectural Decisions

1. **Monorepo Architecture:**
   - Clean greenfield TypeScript monorepo using `pnpm` workspaces (with Turborepo or clean workspace scripts).
   - Apps: `/apps/web` (Next.js App Router portal: Agency Workspace + White-Label Client Portal), `/apps/workers` (BullMQ background workers: `crawl-worker`, `sync-worker`, `serp-worker`, `report-worker`).
   - Packages: `/packages/db`, `/packages/providers`, `/packages/ai`, `/packages/mcp`.

2. **Zero Supabase / Zero Idle-Sleep Services:**
   - All core infrastructure runs self-hosted via Docker Compose (`/docker/`): PostgreSQL 16, Redis 7, `SEOnaut`, and `Umami` sidecars.
   - Never introduce Supabase dependencies or hosted idle-sleep services.

3. **Database & Tenant Isolation:**
   - PostgreSQL 16 + Drizzle ORM with strict PostgreSQL Row-Level Security (RLS) on all tenant-scoped tables.
   - Global API cache tables live outside tenant RLS so cached lookups are shared across clients.

4. **Authentication & RBAC:**
   - Better Auth (`@better-auth/drizzle-adapter` + `organization` plugin) enforcing 4 roles:
     - `agency_super_admin`: full control, API keys, spend caps, force-refresh.
     - `agency_analyst`: assigned projects, audits, keyword/competitor research within caps.
     - `client_admin`: own org read-only dashboards, PDF export, invite viewers — **HARD $0 paid API allowance**.
     - `client_viewer`: assigned project read-only dashboards & published reports — **HARD $0 paid API allowance**.

5. **Cost-First Data Waterfall (Pay-As-You-Go Guardrail):**
   Every SEO data request MUST follow this strict 3-step waterfall:
   - **Step 1:** Check PostgreSQL Global Cache (14–30 day TTL). Return immediately on hit (\$0).
   - **Step 2:** Check Free First-Party / Open Providers (GSC API, GA4 API, Bing Webmaster API, OpenPageRank API, PageSpeed Insights API, local `SEOnaut` crawl DB).
   - **Step 3:** Verify `api_usage_ledger` monthly budget cap and agency role -> dispatch Paid Pay-As-You-Go provider (`DataForSEO` Standard Queue / Labs, `Serper.dev`).
   - Default `DATAFORSEO_ENV=sandbox` during all development and testing. Never use DataForSEO Live mode for bulk or scheduled jobs.

6. **LLM & Skills Layer:**
   - Unified AI wrapper using Vercel AI SDK (`ai`, `@ai-sdk/google`, `@ai-sdk/anthropic`) controlled via env vars (`AI_PROVIDER`, `AI_MODEL_FAST`, `AI_MODEL_QUALITY`) so Gemini and Claude models can be swapped or routed per task without code changes.
   - Dedicated `/packages/mcp` server exposing read-only project tools for AI SEO skills.

---

## 2. Strict Coding Invariants

- **Zod Validation Everywhere:** Always validate all user inputs, server action payloads, API route bodies/params, and external API provider responses with Zod schemas.
- **Server-Side RBAC & Cost Enforcement:** Never allow Client roles (`client_admin`, `client_viewer`) to trigger live paid API requests or crawls. Enforce all role checks, tenant boundaries, and budget caps on the server (API routes, Server Actions, and BullMQ workers) — never UI-only.
- **Spec-Driven Milestone Execution:** Always read the matching `/docs/` specification (`01_PRD.md` through `05_EXECUTION_ROADMAP.md`) before implementing any milestone. Execute only one milestone at a time with explicit verification tests before proceeding.
