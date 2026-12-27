# 19 — AssignXperts Security Audit Suite (Separate Workspace, Claude-Orange Theme, Gemini-Only AI)

> **Goal:** Turn AssignXperts into a dual-product platform — **SEO & GEO Suite** (blue `#4361EE`) and **Security & Hardening Suite** (Claude orange `#D97757`) — sharing the same Better Auth users, organizations, projects, RBAC, and PostgreSQL RLS database, with **zero Anthropic spend** for Security AI tasks.

---

## 1. Core Architectural Guarantees (Non-Negotiable)

1. **Shortcut-Activated Super-Admin Suite Separation (`Ctrl+Shift+S`):**
   - `/login` stays unchanged (standard sign-in redirects agency users to `/agency` and client users to `/portal`).
   - Switch between **SEO Platform** (`/agency/...`, `#4361EE` blue) and **Security Audit** (`/security/...`, `#D97757` Claude orange) using the keyboard shortcut **`Ctrl+Shift+S`** (ignoring inputs/textareas/selects/`contentEditable`), plus a subtle header switcher pill visible **only** to `agency_super_admin`.
   - **Strict Server-Side Super-Admin Enforcement:** Every `/security/...` page and `/api/security/...` API endpoint enforces `requireSuperAdmin()` (`401` / redirect to `/login` when unauthenticated; `403` / redirect to `/agency` or `/portal` for `agency_analyst`, `client_admin`, and `client_viewer`).
   - Zero duplicate accounts, orgs, or projects: both suites operate on the exact same `organization`, `projects`, `member`, and `session` tables.
   - *(Optional future step: client read-only `/security-portal` grade summaries once explicitly requested.)*
2. **Same Design System, Claude-Orange Accent:**
   - Reuses the exact light & dark navy-slate canvas, typography, cards, pill tabs, tables, and motion from `docs/16_V3_UI_REFRESH_SPEC.md`.
   - When `data-suite="security"` is set on `<html>` (or suite layout wrapper):
     - `--accent`: `#D97757` (primary Claude terracotta-orange)
     - `--accent-hover`: `#C26040`
     - `--accent-soft`: `#FDF2EE` (light) / `rgba(217, 119, 87, 0.16)` (dark)
     - `--accent-dark-text`: `#E89275` (high contrast on navy dark mode)
     - Replaces `#4361EE` / `#EEF1FE` blue accents via CSS custom properties without duplicating UI components.
3. **Strict Gemini-Only AI Guardrail (Zero Anthropic Spend):**
   - Security AI calls pass `forceVendor: "google"` (new option in `packages/ai/src/router.ts`) and read `SECURITY_GEMINI_API_KEY` first, falling back to `GOOGLE_GENERATIVE_AI_API_KEY` — **never** falling back to `ANTHROPIC_API_KEY`.
   - Supports optional comma-separated key pool (`SECURITY_GEMINI_API_KEYS`) for round-robin / 429 quota rotation across free/extra Gemini keys!
   - All LLM usage is still logged in `api_usage_ledger` with `metadata_json.suite = "security"`.
4. **Defensive-Only Security Boundaries:**
   - Only audits authenticated org-owned `projects.normalizedDomain` targets (validated via `validateHttpTargetUrl` SSRF guard) or explicitly uploaded/connected repos.
   - **Never** stores raw leaked secrets: every secret match is masked (`sk_live_***...` / SHA-256 fingerprint) before DB insertion.
   - **Never** runs destructive exploits, brute-force password guessing, or fake checkout submissions against live sites.
   - Client roles (`client_admin`, `client_viewer`) have **hard `$0` scan/AI allowance** and only see explicitly published, non-sensitive summary grades.

---

## 2. Open-Source Tools, Repos, Free APIs & AI Skills

### A. Built-in Zero-RAM Node/TypeScript Engines (`$0`, ARM64-safe)
| Check Area | Engine | Cost |
|---|---|---|
| HTTP headers, cookies (`HttpOnly`/`Secure`/`SameSite`), CORS reflection, mixed content, SRI, `noopener` | Native `fetch` + `cheerio` (already in repo) + `validateHttpTargetUrl` | `$0` |
| TLS protocol, cipher, cert issuer, expiry countdown | Node built-in `tls.connect` | `$0` |
| DNS SPF, DMARC, DKIM selectors, CAA, MX, DNSBL | Node built-in `dns.promises` | `$0` |
| Sensitive public paths (`/.env`, `/.git/HEAD`, `/phpinfo.php`, `/wp-config.php.bak`, `/server-status`, `/.well-known/security.txt`, `/admin` exposure, 404 stack traces) | Safe `HEAD` / tiny prefix `GET` locked to project domain | `$0` |
| JS bundle secret leaks (masked), `localStorage` token patterns, exposed `*.js.map` source maps, dangerous DOM sinks (`eval`, `document.write`) | Regex + AST-lite scanner | `$0` |
| Tech stack & CMS fingerprinting | Reuse existing `packages/providers/src/free/tech-detect.ts` | `$0` |

### B. Free External Security APIs (Cached 7–30 Days in PostgreSQL)
| API | Purpose | Key Required? |
|---|---|---|
| **OSV.dev** (`api.osv.dev/v1/querybatch`) | Known CVEs across npm/pnpm/PyPI/Go/etc. dependencies | No (`$0`, unlimited) |
| **MDN HTTP Observatory v2** (`observatory-api.mdn.mozilla.net`) | Independent A+–F security header grading | No (`$0`, rate-limited) |
| **crt.sh** (`crt.sh/?q=%.<domain>&output=json`) | Certificate Transparency subdomain & SSL history discovery | No (`$0`) |
| **Google Safe Browsing v4** | Malware, phishing & unwanted software blacklist check | Free quota (existing GCP key) |
| **URLhaus (abuse.ch)** | Malware payload / hosting reputation | Free auth key |
| **AbuseIPDB v2** | Hosting IP abuse confidence score (1,000/day free) | Free API key |
| **SSL Labs API v4** *(optional on-demand)* | Deep TLS grading & weak cipher detection | Free email registration |

### C. Open-Source ARM64 Docker/CLI Scanners (On-Demand Jobs in Worker)
*(All have official `linux/arm64` images for Oracle Cloud — invoked on-demand with memory caps, NOT left running idle!)*
| Repo / Tool | Purpose | Covers |
|---|---|---|
| **Retire.js** (`RetireJS/retire.js`) | Outdated/vulnerable frontend JS library detection | Client-side CVEs (`jquery`, `lodash`, etc.) |
| **Gitleaks** (`zricethezav/gitleaks`) | Code & git history secret leak detection (always masked) | `.env` in Git, leaked keys, hardcoded JWTs |
| **OSV-Scanner** (`google/osv-scanner`) | Lockfile/repo dependency CVE audit | Vulnerable dependencies |
| **Semgrep** (`semgrep/semgrep` + `p/owasp-top-ten`, `p/security-audit`, `p/secrets`) | SAST static code analysis (CWE & OWASP tagged) | SQLi, XSS, SSRF, BOLA/IDOR, auth, logs, uploads, webhooks |
| **Trivy** (`aquasec/trivy`) *(optional)* | Dockerfile, IaC, container & config misconfigs | Docker/K8s/Terraform hardening |
| **testssl.sh** (`drwetter/testssl.sh`) *(optional)* | Deep TLS/cipher/vulnerability check | Heartbleed, POODLE, TLS 1.0/1.1 |

*(We intentionally do NOT deploy DefectDojo or always-on OWASP ZAP — our Security Suite UI replaces DefectDojo with much lower RAM on Oracle Cloud.)*

### D. Security Standards & Gemini-Only AI Skills (`packages/ai/skills/`)
- Standards: **OWASP Top 10**, **OWASP ASVS**, **CWE**, **RFC 9116**, **103-Point Pre-Launch Checklist**.
- 4 dedicated **Gemini-only** skills (`forceVendor: "google"`):
  1. `security-remediation-coach.skill.md` — Exact Next.js / Express / Nginx / Cloudflare / SQL fix snippet per finding.
  2. `security-code-triage.skill.md` — Prioritizes Semgrep/Gitleaks/OSV findings into P0/P1/P2 and flags likely false positives.
  3. `security-business-logic-qa.skill.md` — Generates project-specific Playwright verification tests for business-logic flaws (price tamper, `-1` qty, coupon replay, fake payment, admin signup, IDOR, MFA, AI prompt injection).
  4. `security-executive-report.skill.md` — Clean summary for PDF & `.docx` security reports.

---

## 3. Exact 8-Step Implementation Roadmap (One Verified Step at a Time)

### Step 1 — `Ctrl+Shift+S` Super-Admin Switcher + Claude-Orange Theme + Gemini-Only AI Guardrail
- Keep `/login` unchanged; add **`Ctrl+Shift+S`** global shortcut listener + subtle header switcher pill visible **only** to `agency_super_admin` (`apps/web/src/lib/suite-switcher.ts`, `SuiteShortcutListener.tsx`, `AppShell.tsx`).
- Add `[data-suite="security"]` CSS variable overrides (`#D97757` Claude terracotta-orange replacing `#4361EE` blue across both light and dark modes, with `#C96442`/`#C26040` high-contrast solid buttons and `#E89275` dark-mode accent text).
- Update `packages/ai/src/router.ts` to support `forceVendor?: "google" | "anthropic"`, `suite?: "seo" | "security"`, `SECURITY_GEMINI_API_KEY`, and comma-separated `SECURITY_GEMINI_API_KEYS` pool rotation — unit-tested so Security can **never** call Anthropic even on 429/529/quota errors or missing Gemini keys.
- Create super-admin-guarded `/security` landing shell (`apps/web/src/app/security/layout.tsx`, `page.tsx`, `GET /api/security/status`) returning `403` / redirecting away for all non-`agency_super_admin` roles.

### Step 2 — Database Schema & Strict RLS (`0027_security_suite.sql`)
- Tables (all `ENABLE/FORCE ROW LEVEL SECURITY`, agency-read/write unless published):
  - `security_audit_runs` (project_id, scan_type `'live'|'repo'|'full'`, status, overall_score, grade, category_scores_json, tool_versions_json, started_at, completed_at)
  - `security_audit_issues` (run_id, category, rule_id, cwe_id, owasp_ref, severity, status, url_or_file, line_number, title, evidence_masked, recommendation, fingerprint_hash, diff_status `'new'|'persisting'|'fixed'`)
  - `security_checklist_items` (project_id, item_code `1..103`, section, verification_mode `'auto_live'|'auto_repo'|'manual_qa'`, status `'pass'|'fail'|'warn'|'pending'|'not_applicable'`, auto_source, notes, updated_by, updated_at)
  - `security_repo_connections` (project_id, repo_url, branch, encrypted_token/iv/tag via AES-256-GCM — super-admin write only)
  - `security_publications` (frozen client-safe security grade snapshots, zero raw leak paths)
- Full RLS isolation unit tests (`test:rls`).

### Step 3 — Live Passive Security Scanner Engine (`packages/providers/src/security/`)
- Modular pure TypeScript scanners (`$0`, SSRF-safe, masked secrets):
  - `headers-cookies.ts` (CSP, HSTS, XFO, XCTO, Referrer-Policy, Permissions-Policy, COOP/CORP, `Set-Cookie`, `Server`/`X-Powered-By`)
  - `tls-dns.ts` (TLS version/cipher/cert expiry, HTTP→HTTPS redirect, SPF, DMARC, DKIM common selectors, CAA, MX)
  - `exposure-cors.ts` (benign `/.env`, `/.git/HEAD`, `/phpinfo.php`, `/wp-config.php.bak`, `/server-status`, `/.well-known/security.txt`, `/admin` exposure, 404 stack trace leak, CORS reflection test)
  - `js-bundle-leaks.ts` (masked secret regex scanner, `*.js.map` source maps, `localStorage` token heuristics, DOM XSS sinks, missing SRI, missing `noopener`, Retire.js-style outdated JS lib version checks)
  - `external-intel.ts` (`crt.sh` subdomains, MDN HTTP Observatory v2, optional Google Safe Browsing / URLhaus / AbuseIPDB / SSL Labs with 7–30d DB caching)
- Deterministic unit tests with mock HTTP/DNS/TLS fixtures + secret masking assertions.

### Step 4 — Codebase, Dependency & Migration Scanner (`OSV.dev`, `Gitleaks`, `Semgrep` + Built-in Rules)
- `osv-client.ts`: parses `package.json`, `pnpm-lock.yaml`, `package-lock.json`, `requirements.txt` → batch-queries free `api.osv.dev/v1/querybatch`.
- Built-in static code rules (works even when Docker CLI scanners aren't attached) + optional worker runner invoking `gitleaks`, `semgrep` (`p/owasp-top-ten`, `p/security-audit`), and `trivy` on-demand:
  - SQLi (raw interpolation / `sql.raw`), XSS (`dangerouslySetInnerHTML`), SSRF (`fetch(reqUrl)`), missing auth/role/owner checks (BOLA/IDOR), missing webhook HMAC verification, missing `ENABLE ROW LEVEL SECURITY` in SQL migrations, weak password hashing, hardcoded JWT/default creds, `console.log` leaking secrets, missing upload MIME/size validation, missing rate limiting, missing `AbortSignal.timeout`, missing DB indexes/FKs/unique constraints, and AI prompt-injection delimiter checks.
- Strictly read-only, capped file size/count, zero secret storage (masked lines only).

### Step 5 — BullMQ Security Worker & Agency APIs
- New queue `security-queue` (or job type in workers) with concurrency `1` + memory safeguards.
- Agency APIs under `/api/security/projects/[id]/...` (**`requireSuperAdmin`**, Zod validated, RLS):
  - `GET/POST audits`, `GET audits/[runId]/issues`, `POST scan-repo` (or upload lockfile/archive), `GET/PATCH checklist` (auto-syncs all live/repo checks into the 103-point scorecard!), `POST ai-remediate` (Gemini-only!), `POST publish` (optional client-safe grade snapshot), `GET export-docx`.
- RBAC test suite confirming `agency_analyst`, `client_admin`, and `client_viewer` all get `403` on every `/api/security/...` endpoint and are redirected away from `/security/...` pages.

### Step 6 — Dedicated Security Suite UI (Claude-Orange Theme)
- `/security` (Org overview: project security grades, P0 critical leaks, expiring SSL certs, CVE count).
- `/security/projects/[id]` (Overview: `0–100` Security Grade ring, 6 segmented category tiles, diff vs prior scan, exposed-secret masked alert banner, SSL/DNS/Observatory summary).
- `/security/projects/[id]/findings` (Filterable findings table: category, severity, CWE/OWASP, `new`/`persisting`/`fixed`, Gemini **"Generate Fix Patch"** button, **"Add to Tasks"**).
- `/security/projects/[id]/code` (Connect/upload repo or `package.json`, run OSV.dev + Gitleaks + Semgrep scan, subdomain `crt.sh` inventory).
- `/security/projects/[id]/checklist` (Interactive **103-Point Pre-Launch Production Checklist** + business-logic QA test templates for `#4 edit price`, `#5 -1 qty`, `#6 fake payment`, `#7 coupon 100x`, `#8 admin signup`, `#9 OTP guess`, `#10 prompt injection`).
- `/security/projects/[id]/reports` (Branded orange Security PDF + `.docx` Playbook export).
- `/security-portal/projects/[id]` (Optional white-label read-only client grade view — zero raw leak paths).

### Step 7 — Gemini-Only AI Skills, `.docx` Security Playbook & `@seo/mcp` Upgrade
- Add the 4 Gemini-only skills in `packages/ai/skills/`.
- Build **Security Hardening Playbook `.docx`** (using `docx-helpers.ts` styled in `#D97757` Claude orange with exact patch snippets + machine-readable JSON for coding agents).
- Add `get_security_audit` and `get_security_checklist` read-only tools to `@seo/mcp` (`https://mcp.assignx.in/mcp`) so Claude/Antigravity can patch both SEO **and** Security bugs in one workflow!

### Step 8 — Full Verification, Dark/Light QA & Live Oracle Deployment
- Full `pnpm -r typecheck`, `test:rls`, `test:rbac`, Security unit tests, Playwright visual verification of both **SEO (Blue)** and **Security (Claude-Orange)** in light + dark mode.
- Deploy to Oracle Cloud (`web`, `workers`, `mcp`) and run a full live defensive scan on `aurextruckparts.com.au`.

---

## 4. Complete Coverage Map (Every List Item + 103 Production PDF + Architecture Domain)

*(Note: Items 1–6 of the separate 27-point Security Checklist are explicitly mapped below; checks 7–27 can be appended verbatim if that separate PDF is uploaded later.)*

### 4.1 The 14 Real-World Attack Scenarios & 20 Required Security Checks
| # / Check | Threat / Requirement | Automated / QA Mode | Exact Implementation |
|---|---|---|---|
| Attack #1 | Type `/admin` | `auto_live` | Probe common admin paths (`/admin`, `/wp-admin`, `/administrator`, `/studio`, `/dashboard`) cleanly; flag public `200` without auth redirect. |
| Attack #2 | Change the ID in the URL (BOLA / IDOR) | `auto_repo` + `manual_qa` | Static rule + Semgrep (`p/owasp-top-ten`) flags route params/query IDs without session/org/owner check + Playwright ID-swap test template. |
| Attack #3 | API key in the browser | `auto_live` + `auto_repo` | Scan HTML, inline scripts & fetched JS chunks for `sk_live`, `AIza`, `sk-ant`, `ghp_`, `xoxb`, AWS keys (always masked/hashed); `Gitleaks` + bundle scanner. |
| Attack #4 | Edit the price | `manual_qa` | Server-side authoritative price lookup checklist + negative-test Playwright template tampering payload price fields. |
| Attack #5 | Order `-1` items | `auto_repo` + `manual_qa` | Zod positive-integer schema check (`z.number().int().positive()`) + negative quantity Playwright template. |
| Attack #6 | Fake a payment | `auto_repo` + `manual_qa` | Require cryptographic webhook verification (`Stripe`/`Razorpay`) instead of success-URL redirects + QA replay test. |
| Attack #7 | Redeem it 100 times | `auto_repo` + `manual_qa` | Require atomic DB transaction + unique redemption constraint + row locking (`SELECT ... FOR UPDATE`) + concurrency QA test. |
| Attack #8 | Admin at signup | `auto_repo` + `manual_qa` | Static rule flags mass-assignment (`...body` / client `role` accepted in signup/profile routes) + signup role-injection QA test. |
| Attack #9 | Guess the login code (OTP/login brute force) | `auto_live` + `auto_repo` + `manual_qa` | Check rate-limit headers (`RateLimit-*` / `Retry-After`) on auth routes, middleware rate limiting check, short OTP expiry & attempt lockout QA. |
| Attack #10 | Prompt-inject your AI | `auto_repo` + `manual_qa` | Check untrusted input delimiters (`wrapUntrustedContext`), Zod output validation, tool-call permission scoping + adversarial prompt QA test. |
| Attack #11 | Script in your username (XSS) | `auto_live` + `auto_repo` | Check CSP, `HttpOnly`, dangerous DOM sinks (`dangerouslySetInnerHTML`, `innerHTML`, `eval`, `document.write`) + Semgrep XSS rules. |
| Attack #12 | Upload a non-photo | `auto_repo` + `manual_qa` | Check magic-byte/MIME allowlist, size limits, non-executable storage & Content-Disposition headers in upload handlers. |
| Attack #13 | `.env` in Git / public webroot | `auto_live` + `auto_repo` | Probe `/.env`, `/.env.local`, `/.git/HEAD`, `/.git/config` + run `Gitleaks` across git commit history (always masked). |
| Attack #14 | Query your database (SQLi / Raw DB leaks) | `auto_live` + `auto_repo` | Probe verbose error/404 stack traces (`pg_`, `SQLSTATE`, `PrismaClient`) + static/Semgrep checks for string interpolation in SQL / `sql.raw`. |
| Security Check | Block Cross-Site Scripting (XSS) | `auto_live` + `auto_repo` | Strict CSP (`script-src`, no `unsafe-eval`), escaped templates, zero unsanitized `dangerouslySetInnerHTML`. |
| Security Check | Add CSRF Protection | `auto_live` + `auto_repo` | Verify `SameSite=Lax|Strict` cookies + CSRF/Origin verification on state-changing routes. |
| Security Check | Validate File Uploads | `auto_repo` | MIME + magic-byte allowlist + byte-size cap + extension sanitization. |
| Security Check | Fix Broken Object Level Authorization (BOLA) | `auto_repo` + `manual_qa` | Ownership & org-scope check (`orgId` / `userId`) on every single-record route. |
| Security Check | Rate Limiting | `auto_live` + `auto_repo` | Rate-limit middleware check on auth, OTP, webhook, and expensive API routes + header inspection. |
| Security Check | Secure JWT Secrets | `auto_repo` | Reject weak/short/hardcoded JWT secrets (`"secret"`, `"dev"`), enforce HS256 secret entropy or RS256/EdDSA + expiry. |
| Security Check | Keep API Secrets Server-Side | `auto_live` + `auto_repo` | Reject `NEXT_PUBLIC_*` / `VITE_*` prefixes on secret names & JS bundle secret hits. |
| Security Check | Hash Passwords Securely | `auto_repo` | Require Argon2id / bcrypt / scrypt; flag MD5, SHA1, unsalted SHA256, or plaintext storage. |
| Security Check | Add Multi-Factor Auth (MFA/2FA) | `auto_repo` + `manual_qa` | Verify TOTP/WebAuthn/MFA enforcement for admin/privileged roles. |
| Security Check | Tighten CORS Settings | `auto_live` + `auto_repo` | Active passive preflight/Origin reflection check (`Access-Control-Allow-Origin: *` + `Allow-Credentials: true`, or blind Origin echo). |
| Security Check | Remove Auth Token from `localStorage` | `auto_live` + `auto_repo` | Regex/AST scan JS bundles & code for `localStorage.setItem` / `sessionStorage.setItem` storing `token`, `jwt`, `auth`, `session`. |
| Security Check | Enforce Permissions Server-Side | `auto_repo` | Verify session + role guards in every API Route / Server Action / worker producer (never UI-only). |
| Security Check | Enable Row-Level Security (RLS) | `auto_repo` | Parse `*.sql` migrations: flag tenant tables missing `ENABLE ROW LEVEL SECURITY` / `FORCE ROW LEVEL SECURITY` / `CREATE POLICY`. |
| Security Check | Verify Webhook Signatures | `auto_repo` | Flag Stripe/GitHub/Shopify/Svix webhook handlers missing HMAC signature + timing-safe compare verification. |
| Security Check | Check for SSRF | `auto_repo` | Flag `fetch`/`axios` calls using user-controlled URLs without private-IP/cloud-metadata (`169.254.169.254`) blocklists. |
| Security Check | Remove Exposed Source Maps | `auto_live` | Check `<script src>` `.js.map` accessibility & `SourceMap` response headers in production. |
| Security Check | Change Default Credentials | `auto_repo` + `manual_qa` | Flag `admin/admin`, `postgres/postgres`, `password123`, seeded default creds active in prod env configs. |
| Security Check | Keep Sensitive Data Out of Logs | `auto_repo` | Flag `console.log`/`logger.*` logging `password`, `token`, `authorization`, `cookie`, `secret`, `req.headers`, `req.body`. |
| Security Check | Update Vulnerable Dependencies | `auto_live` + `auto_repo` | `Retire.js` on live frontend bundles + `OSV.dev` / `OSV-Scanner` batch audit on lockfiles (`pnpm-lock.yaml`, `package-lock.json`, `requirements.txt`). |
| 27-Pt #1–#6 | Secrets, Env Vars, Git Leaks, Admin Pages, Auth, User Permissions | `auto_live` + `auto_repo` | Mapped cleanly across Attacks #1, #2, #3, #13 and Auth/RBAC rules *(checks #7–#27 ready to import on upload)*. |

---

### 4.2 Full 103-Point Pre-Launch Production Checklist (Verbatim from Attached PDF)

Every single one of the **103 items** is seeded into `security_checklist_items` (`item_code 1..103`), grouped by the 9 PDF sections:

1. **Database & Data Management (`#1–#14`)**
   - `#1 Indexes` (`auto_repo`: SQL/Drizzle foreign-key/filter index lint)
   - `#2 N+1 Queries` (`auto_repo`: static rule flagging `await db.` / `prisma.` inside `for`/`map` loops)
   - `#3 Connection Pooling` (`auto_repo`: check Pool/PgBouncer config vs unbounded client per request)
   - `#4 Migrations` (`auto_repo`: verify migration folder & snapshot files exist; flag `push --force` in scripts)
   - `#5 Migration Rollbacks` (`manual_qa`: documented down-migration / snapshot restore drill before schema deploy)
   - `#6 Backups` (`manual_qa`: automated off-host daily Postgres backup schedule verified)
   - `#7 Testing a Restore` (`manual_qa`: timed restore onto staging/scratch Postgres verified)
   - `#8 Transactions` (`auto_repo` + `manual_qa`: multi-write checkout/balance routes wrapped in `db.transaction`)
   - `#9 Race Conditions` (`auto_repo` + `manual_qa`: concurrent balance/stock/coupon checks)
   - `#10 Row Locking` (`auto_repo` + `manual_qa`: `FOR UPDATE` / atomic conditional SQL `UPDATE` on balances/inventory)
   - `#11 Unique Constraints` (`auto_repo`: check unique constraints on emails, slugs, idempotency keys)
   - `#12 Foreign Keys` (`auto_repo`: check `.references()` / `FOREIGN KEY` relations on child tables)
   - `#13 Soft Deletes` (`auto_repo` + `manual_qa`: `deletedAt` / `isArchived` pattern for audit-critical entities)
   - `#14 Pagination` (`auto_repo`: flag unbounded `.findMany()` / `select()` without `LIMIT` on list endpoints)

2. **Performance & Infrastructure (`#15–#36`)**
   - `#15 Timezones` (`auto_repo`: check `timestamptz` / UTC usage; flag naive local `timestamp`)
   - `#16 Caching` (`auto_live` + `auto_repo`: Redis / HTTP `Cache-Control` / `ETag` verification)
   - `#17 Cache Invalidation` (`manual_qa`: verify mutations purge/bump stale keys immediately)
   - `#18 Load Testing` (`manual_qa`: k6/Artillery template script targeting critical routes & tracking P95/P99)
   - `#19 Cold Starts` (`auto_live` + `manual_qa`: measure TTFB variance + serverless keep-warm/container sizing check)
   - `#20 Timeouts` (`auto_repo`: flag external `fetch`/`axios` missing `AbortSignal.timeout` / `timeout`)
   - `#21 Retries with Backoff` (`auto_repo` + `manual_qa`: exponential backoff + jitter on transient `5xx`/`429` calls)
   - `#22 Idempotency` (`auto_repo` + `manual_qa`: idempotency keys on payments, webhooks, and mutating queues)
   - `#23 Queues` (`auto_repo`: verify BullMQ/queue offload for crawls, emails, exports)
   - `#24 Background Jobs` (`auto_repo`: verify long work does not block HTTP handlers)
   - `#25 Dead Letter Queues` (`auto_repo` + `manual_qa`: failed-job retention, alert, and replay procedure)
   - `#26 Cron Jobs` (`auto_repo` + `manual_qa`: repeatable schedules + missed-run alerting)
   - `#27 Webhooks` (`auto_repo` + `manual_qa`: fast `2xx` ACK + async signature-verified processing)
   - `#28 Webhook Retries` (`auto_repo` + `manual_qa`: duplicate-delivery dedupe via event ID unique key)
   - `#29 Debouncing` (`auto_repo` + `manual_qa`: debounced live search / rapid user triggers)
   - `#30 Autoscaling` (`manual_qa`: replica/HPA/VM headroom & scaling policy verified)
   - `#31 CDN` (`auto_live`: inspect Cloudflare/CloudFront/Fastly/Vercel edge & cache headers)
   - `#32 Image Optimization` (`auto_live`: flag unoptimized multi-MB images, missing WebP/AVIF or dimensions)
   - `#33 Bundle Size` (`auto_live` + `auto_repo`: measure JS payload transfer bytes & chunk count)
   - `#34 Error Tracking` (`auto_repo` + `manual_qa`: Sentry/OpenTelemetry SDK wired for server + client)
   - `#35 Structured Logs` (`auto_repo`: JSON logger with `requestId`/`userId` without leaking PII/secrets)
   - `#36 Uptime Monitoring` (`auto_live` + `manual_qa`: external 1-min probe hitting `/api/health` + status alerts)

3. **Reliability & System Management (`#37–#47`)**
   - `#37 Alerts` (`manual_qa`: Slack/Email/PagerDuty rules on 5xx spikes, OOM, DB saturation)
   - `#38 Health Checks` (`auto_live` + `auto_repo`: probe `/api/health` / `/health` verifying HTTP 200 without leaking env)
   - `#39 Error Boundaries` (`auto_repo`: check Next.js `error.tsx` / `global-error.tsx` / React ErrorBoundary)
   - `#40 Friendly Error Pages` (`auto_live`: trigger random 404 URL, verify branded page with zero stack traces)
   - `#41 Status Page` (`auto_live` + `manual_qa`: check public `/status` or status subdomain link)
   - `#42 Rollbacks` (`auto_repo` + `manual_qa`: immutable image/release tag rollback tested)
   - `#43 Feature Flags` (`auto_repo` + `manual_qa`: high-risk releases guarded by toggle/env flag)
   - `#44 Kill Switches` (`manual_qa`: emergency toggle verified to disable expensive AI/paid features immediately)
   - `#45 Circuit Breakers` (`auto_repo` + `manual_qa`: fast-fail breaker when upstream API repeatedly fails)
   - `#46 Fallbacks` (`auto_repo` + `manual_qa`: stale-cache / graceful degradation path on upstream failure)
   - `#47 Postmortems` (`manual_qa`: incident postmortem template & owner assigned)

4. **Security (`#48–#58`)**
   - `#48 Input Validation` (`auto_repo`: Zod/schema validation on API routes & server actions)
   - `#49 SQL Injection` (`auto_live` + `auto_repo`: ORM/parameterized queries, zero raw interpolation)
   - `#50 XSS` (`auto_live` + `auto_repo`: CSP + HTML escaping + zero unsanitized DOM sinks)
   - `#51 CSRF` (`auto_live` + `auto_repo`: `SameSite` cookies + Origin/CSRF protection)
   - `#52 CORS` (`auto_live` + `auto_repo`: strict allowlisted origins, zero wildcard + credentials)
   - `#53 SSRF` (`auto_repo`: private-IP/DNS-rebinding blocklist on user URLs)
   - `#54 Password Hashing` (`auto_repo`: Argon2/bcrypt/scrypt verified)
   - `#55 Session Expiry` (`auto_repo` + `manual_qa`: explicit TTL + revoke-all-sessions button)
   - `#56 Token Rotation` (`auto_repo` + `manual_qa`: refresh token rotation & key revocation runbook)
   - `#57 OAuth Scopes` (`auto_repo` + `manual_qa`: minimal least-privilege scopes audited)
   - `#58 2FA` (`auto_repo` + `manual_qa`: MFA/OTP enforced on privileged accounts)

5. **Deployment & Development Workflow (`#59–#75`)**
   - `#59 Webhook Signatures` (`auto_repo`: cryptographic HMAC verification on webhooks)
   - `#60 Upload Limits` (`auto_repo`: max size + MIME/extension allowlist enforced)
   - `#61 Dependency Updates` (`auto_repo`: `OSV.dev` / `OSV-Scanner` CVE check clean)
   - `#62 Least Privilege` (`auto_repo` + `manual_qa`: DB/API/service accounts scoped minimally)
   - `#63 Git Branches` (`manual_qa`: protected `main` branch + PR workflow)
   - `#64 Code Review` (`manual_qa`: peer/AI review gate before merge)
   - `#65 Tests` (`auto_repo`: test scripts & unit/integration/RBAC suites present and passing)
   - `#66 CI/CD` (`auto_repo`: `.github/workflows/*` checks typecheck, lint, test, security scan)
   - `#67 Staging` (`manual_qa`: staging mirror tested before prod promote)
   - `#68 Dev vs Prod` (`auto_repo` + `manual_qa`: separate DB/keys/buckets verified; `SANDBOX` default in dev/test)
   - `#69 Preview Deploys` (`manual_qa`: PR preview environments available)
   - `#70 Seed Data` (`auto_repo`: idempotent seed scripts checked)
   - `#71 Versioning` (`auto_repo`: `package.json` SemVer + release tags + `/v1` API versioning where public)
   - `#72 Changelogs` (`auto_repo`: `CHANGELOG.md` or release notes maintained)
   - `#73 Infrastructure as Code` (`auto_repo`: Docker Compose / Dockerfile / Terraform / Helm scanned via `Trivy`)
   - `#74 DNS` (`auto_live`: A/AAAA/CNAME/MX/CAA/NS consistency + pre-cutover TTL verified)
   - `#75 SSL Renewal` (`auto_live`: TLS cert expiry countdown > 21 days + auto-renewal check)

6. **Email, Payments & Billing (`#76–#83`)**
   - `#76 Email SPF + DKIM` (`auto_live`: DNS TXT SPF, DMARC `p=quarantine|reject`, DKIM selector lookups)
   - `#77 Stripe Webhooks` (`auto_repo` + `manual_qa`: state updated strictly from signed Stripe/billing webhook)
   - `#78 Failed Payments` (`manual_qa`: dunning retry + user alert + grace period QA)
   - `#79 Refunds` (`manual_qa`: full/partial refund + automatic entitlement revocation QA)
   - `#80 Proration` (`manual_qa`: mid-cycle upgrade/downgrade credit calculation QA)
   - `#81 Sales Tax and VAT` (`manual_qa`: regional GST/VAT/tax collection verified)
   - `#82 Invoices` (`manual_qa`: compliant PDF receipt/invoice generation QA)
   - `#83 Usage Limits` (`auto_repo` + `manual_qa`: server-enforced plan/budget quotas + ledger caps)

7. **User Data & Privacy (`#84–#90`)**
   - `#84 Account Deletion` (`auto_repo` + `manual_qa`: verified user delete/anonymize cascade)
   - `#85 Data Export` (`auto_repo` + `manual_qa`: JSON/CSV GDPR data-export endpoint QA)
   - `#86 Privacy Policy` (`auto_live`: probe `/privacy` + `/terms` HTTP 200 & visible footer links)
   - `#87 Cookie Consent` (`auto_live`: check tracking/analytics scripts blocked before consent when required)
   - `#88 Analytics` (`auto_live` + `auto_repo`: check GA/Umami/PostHog does not pass PII emails/phones in query/events)
   - `#89 Accessibility` (`auto_live`: alt text, form labels, `lang`, contrast, keyboard focus checks)
   - `#90 SEO Basics` (`auto_live`: `<title>`, meta description, Open Graph, `robots.txt`, `sitemap.xml`)

8. **AI Application Development (`#91–#102`)**
   - `#91 Prompt Injection` (`auto_repo` + `manual_qa`: untrusted delimiters + no unsanitized prompt concat)
   - `#92 Token Costs` (`auto_repo`: input/output token ledger tracking per org/user)
   - `#93 Spend Caps` (`auto_repo` + `manual_qa`: hard pre-flight budget cap returning HTTP 402)
   - `#94 Context Limits` (`auto_repo` + `manual_qa`: truncation/summarization guard before max model context)
   - `#95 Model Fallbacks` (`auto_repo`: backup model/key-pool fallback without violating suite vendor isolation)
   - `#96 Streaming` (`manual_qa`: streaming UI verification for long interactive AI completions)
   - `#97 Provider Rate Limits` (`auto_repo`: 429 retry/queue handling + multi-key pool rotation)
   - `#98 Evals` (`auto_repo` + `manual_qa`: deterministic AI schema & regression eval suite)
   - `#99 Hallucination Checks` (`auto_repo`: strict Zod structured outputs + grounded citation verification)
   - `#100 Embeddings` (`manual_qa`: versioned embedding model + chunking policy)
   - `#101 Vector Search` (`auto_repo` + `manual_qa`: tenant/auth metadata pre-filter on RAG retrieval)
   - `#102 Caching AI Answers` (`auto_repo`: DB/Redis prompt-hash cache for repeated completions)

9. **Bonus Check (`#103`)**
   - `#103 Disaster Recovery Drills` (`manual_qa`: full runbook drill covering app, secrets rotation, DNS failover, and Postgres PITR/restore)

---

### 4.3 Core Infrastructure, Architecture, Networking & Resilience Domain (Full Coverage Matrix)

All engineering & system-design topics from your master list are explicitly tracked inside a dedicated **"Architecture & Resilience"** category in the Security Suite — split honestly between **Automated Probes/Code Checks** and **Pre-Production Architecture Scorecard + Templates**:

| Domain | Auto-Detected (`auto_live` / `auto_repo`) | Interactive Architecture Scorecard & Runbook (`manual_qa`) |
|---|---|---|
| **Core Infrastructure & Architecture** | Reverse Proxy & CDN edge detection (`Cloudflare`/`Nginx`/`Envoy` headers), API Gateway / Rate-Limit headers, `Docker`/`Compose`/`Kubernetes`/`Helm`/`Terraform` linting via `Trivy` (`Step 4`), BullMQ Queues/DLQ/Retries/Timeouts code scan (`#20–#25`). | Load Balancing health-pool design, Service Discovery, Circuit Breakers (`#45`), Exponential Backoff (`#21`), Idempotency (`#22`), Pub/Sub & Event-Driven contracts, Distributed Transactions / Saga compensation plan. |
| **Databases & Performance** | N+1 Query loop scan, Connection Pooling check, Indexes/FKs/Unique Constraints, Transactions & Row Locking (`FOR UPDATE`) SQL/ORM scan, SSE/WebSocket endpoint inspection, Zod Data Validation (`#48`). | Read Replicas lag tolerance, Long Polling vs WebSockets/SSE choice, Query Optimization (`EXPLAIN ANALYZE` top 10), CAP Theorem & Eventual Consistency documented, Optimistic vs Pessimistic Locking, Distributed Locks (Redlock), Partitioning/Sharding thresholds, Replication & Leader Election failover, Deadlock retry policy. |
| **Deployments & Reliability** | `/api/health` Liveness/Readiness probe HTTP check (`#38`), CI/CD workflow scan (`.github/workflows`), Error Tracking & Structured Logs scan (`#34–#35`). | Blue-Green / Canary / Rolling Deployment strategy & Rollback SLA (`#42`), Feature Flags (`#43`), Cache Invalidation (`#17`), Alerts (`#37`), Distributed Tracing (`traceparent` / OpenTelemetry), SLOs, Error Budgets & Observability dashboards. |
| **Security (Infra Layer)** | TLS protocol/cipher (`tls.connect` + optional `testssl.sh`), HSTS/HTTPS redirect (Encryption in Transit), WAF presence check (`cf-ray` / WAF headers), JWT/OAuth, SQLi, XSS, CSRF, SSRF, Secrets Management. | IAM least-privilege matrix (`#62`), DDoS mitigation & rate-limit tiers, Encryption at Rest (Postgres volume/KMS + column AES-256-GCM key rotation). |
| **Operations & Resilience** | Serverless/Container memory & timeout limits in Compose/IaC manifests, AI/API cost-cap guardrails (`api_usage_ledger`). | Backup & Disaster Recovery (`#6–#7`, `#103`), Automated Failover, Multi-Region strategy, Chaos Engineering fault-injection tests, Cost Optimization audit, Cold Starts (`#19`). |
| **Performance Metrics & Networking** | Active TTFB / Latency probe, HTTP/2 & HTTP/3 (`ALPN` + `Alt-Svc` header) detection, DNS records/CAA/TTL check, Webhook endpoint hygiene. | Throughput target (`RPS`), P99 & Tail Latency budgets, Network Partition behavior, NTP / Clock Skew checks, TCP vs UDP / gRPC protocol choices, k6 Load Test report upload (`#18`). |
| **API Versioning & Build Tools** | Public API version prefix check (`/v1` vs unversioned), `package.json` SemVer + lockfile integrity (`Dependency Hell` / `OSV.dev`), Terraform & Helm IaC scan (`Trivy`), Dockerfile build-cache layer check. | Deprecation policy & Changelog discipline (`#71–#72`). |
| **Production Reality** | Health/Status page link presence check (`#41`). | Production Incident runbook, On-Call escalation rotation, Blameless Postmortems (`#47`). |
