# Milestone 11 & 12 — Task ROI Attribution & Zero-Touch Client Onboarding

## Milestone 11 — Before/After Task ROI Attribution
**Goal:** Prove dollar and traffic ROI from completed SEO tasks and CMS publishes without spending extra paid API budget (`$0` read-only GSC attribution).

1. **Pure Calculation & Attribution (`apps/web/src/lib/task-roi.ts`):**
   - Inspects completed `seo_tasks` (`status = 'done'`, `completed_at IS NOT NULL`) that have a `target_url` or `target_keyword`.
   - Compares **14 days before** `completed_at` (`[completed - 14d, completed - 1d]`) vs. **up to 14 days after** (`[completed, min(latestGscDate, completed + 13d)]`) in `gsc_daily_metrics` matching `page` (exact or path suffix) or `LOWER(query) = LOWER(target_keyword)`.
   - Normalizes per-day rates when the post-window has `< 14` days (`measuring` status if `< 3` post-days; `positive`, `neutral`, or `negative` once `>= 3` post-days exist).
   - Calculates `netClicksGain14d`, `netImpressionsGain14d`, `avgRankDelta`, and `estimatedValueLiftMonthly` from `projects.avgConversionValueCents` (assuming conservative 3% click-to-lead rate when GA4 conversion rate is unset).
   - Enforces `client_visible = true` filtering for `client_admin` / `client_viewer` roles.
2. **Automatic Chart Annotation Hook (`apps/web/src/app/api/agency/projects/[id]/tasks/route.ts`):**
   - Marking a task `status: 'done'` automatically logs an annotation in `project_annotations` (`annotationType: 'seo_fix'`) so the Organic Search Performance chart displays markers at the exact fix date.
3. **UI & Portal Publication (`ProAnalyticsPanel.tsx` & `client-publication.ts`):**
   - Surfaced inside `ProAnalyticsPanel` on both Agency Overview and Client Portal Overview (via frozen `proAnalytics` snapshot on Publish).
4. **Verification Gate:** Unit tests for before/after window math (`task-roi.test.ts`), `pnpm --filter @seo/web typecheck`, and `@seo/web build`.

---

## Milestone 12 — Zero-Touch 2-Minute Client Onboarding
**Goal:** Turn a raw client domain into a fully configured project (sitemap, top-5 competitors, initial crawl, Mobile + Desktop Lighthouse, OpenPageRank, and Day-1 Playbook) in one click.

1. **API (`POST /api/agency/projects/onboard`):**
   - Validates `{ organizationId, name, domain, targetCountry, targetLanguage, maxCompetitors, runLighthouse }` via Zod (`requireAgencyRole` + `validateHttpTargetUrl` SSRF guard).
   - Creates (or reuses existing domain in org) the `projects` row.
   - Auto-discovers `sitemap.xml` URLs via `fetchAndDiffSitemap` (`$0`) and saves initial `sitemap_watch_snapshots` + enables `project_automations`.
   - Auto-discovers up to 5 real SERP competitors via `suggestCompetitors` / Google Suggest + Serper/free fallback (`$0` when mocked/free, capped) and saves `project_competitors`.
   - Fetches OpenPageRank (`$0`) for client + discovered competitors into `global_domain_cache`.
   - Queues initial `crawl-queue` surface audit and `lighthouse-site-scan` (Mobile + Desktop) in BullMQ.
   - Returns `{ project, competitorsAdded, sitemapUrlsFound, auditQueued, lighthouseQueued, playbookDownloadUrl }`.
2. **UI Wizard (`AgencyDashboardClient.tsx`):**
   - Adds an **"Auto-Onboard Client"** modal/button right beside **+ New Project** showing step-by-step live completion and direct links to the Overview + Day-1 Playbook `.docx`.
3. **Verification Gate:** RBAC guard (`403` for client roles), Zod/SSRF unit tests, `pnpm -r typecheck`, and `@seo/web build`.
