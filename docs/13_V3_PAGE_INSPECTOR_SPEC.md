# 13 — V3 Page Inspector Spec

**Goal:** visit each important page of any public site in a real browser, the way a visitor and Google would, and report what is wrong with it in plain English: images without metadata, blurry or oversized images, broken alignment, weak or generic writing, irrelevant URL slugs, slow or laggy pages. It works on sites we have no owner access to (only the domain is needed).

**Simplicity rule:** one button ("Inspect pages"), one score per page, and one issue list grouped by type, each with a one-line fix. No new settings screens. Advanced detail (raw rule ids, measurements) lives behind a "Details" toggle.

---

## Phases

Each phase is shipped, deployed and verified on its own before the next one starts.

### Phase 1: Browser checks (free, no AI)

A worker job opens up to N pages (default 10, max 25) in the workers' Chromium, once on mobile (390×844) and once on desktop (1366×900), and records:

| Check | Rule | Example finding |
|---|---|---|
| Image metadata | missing or empty `alt` on content images; camera-style or hash file names (`IMG_1234.jpg`, `DSC0001`, `photo-1.png`, long hex); no `width`/`height` | "3 images have no alt text" |
| Image quality | rendered larger than its natural size (upscaled, looks blurry); file over 300 KB; natural size more than 2.5× the displayed size (wasted bytes); JPEG/PNG where WebP/AVIF would do | "Hero image is shown at 1200px but is only 640px wide" |
| Alignment / layout | page wider than the viewport (horizontal scroll on mobile); visible elements overflowing the viewport edge; text clipped by its container; tap targets under 24×24 px; overlapping interactive elements | "On mobile the page scrolls sideways by 46px" |
| Slug relevance | slug tokens compared with the title and H1 (after stop-word removal and stemming-lite); flags slugs sharing no meaningful word, slugs with IDs or dates only, over 75 characters | "/product/f05-17c-01-atp-tp-75 says nothing about 'over-centre latch'" |
| Speed feel | layout shift during load and scroll (CLS from PerformanceObserver), long tasks over 200 ms while scrolling, DOM size, time to first content | "Page jumps while loading (CLS 0.26)" |
| Design anti-patterns | Impeccable detector (Apache-2.0, `impeccable detect --json <url>`), 63 deterministic rules such as low contrast, tiny text, skipped headings, cramped padding | "Body text has low contrast (3.1:1)" |

Output per page: score 0–100 (weighted: images 25, layout 25, speed 20, design 20, slug 10), issues `{ category, severity, title, fix, evidence, device }`, a mobile and desktop screenshot (JPEG, stored in the reports volume and served through an agency-only route).

**Pages:** the homepage plus the top pages from the latest site audit or Search Console. With neither, the homepage plus same-host links found on it.

**Cost:** $0. Runs in the crawl queue (concurrency 1) so it never competes with crawls for memory.

### Phase 2: AI review (budget-gated)

For each inspected page, one fast-model call (Gemini Flash by default, routed through `@seo/ai`), with Claude as the quality model once its key is set:

- **Writing review:** generic filler, padding, repetition, vague claims, stock AI phrasing, weak calls to action. Patterns adapted from *stop-slop* (MIT, hardikpandya/stop-slop), plus our deterministic phrase list and the LanguageTool grammar check. Findings describe weak writing, never "written by AI": AI-text detection is not reliable enough to accuse a writer.
- **Visual review:** the mobile and desktop screenshots go to a vision model with design principles adapted from *Impeccable* (Apache-2.0, pbakaus/impeccable) to flag layout that looks broken, misaligned or cluttered.
- **Fix suggestions:** rewritten title, meta description, slug and alt text for each failing element.

Guardrails: agency roles only; checked against the monthly budget and recorded in `api_usage_ledger` (provider `ai`); results cached by page content hash so an unchanged page is never re-reviewed.

**Phase 2 as built (Dec 2026):**
- Free writing checks run on every Page check and count in the score (new "Writing" category, weight 20): stock phrases, sentences over 30 words, thin pages (under 150 words, homepage exempt), sentences repeated 3+ times, exclamation overuse, and LanguageTool spelling/grammar (self-hosted sidecar).
- The AI review is an opt-in switch per run. One `fast`-tier call per page (`gemini-3.1-flash-lite` on the server) gets the page text (6,000 characters max), title, meta description, headings, images without alt, the issues already found, and the first-screen screenshots for phone and laptop. Output is Zod-validated: summary, up to 6 writing and 6 visual findings, and suggested title, meta description, H1, slug and alt texts.
- AI findings are shown separately and do not change the page score, so scores stay comparable between runs.
- Cost control: the budget is checked before every call; every call is written to `api_usage_ledger`; the first budget or configuration failure stops AI for the rest of the batch; an unchanged page (same text hash, `content_hash` column) reuses its last review for $0.
- Data: `page_inspections.ai_review_json` and `content_hash` (migration 0023).

### Phase 3: Fixes in the workflow

- Inspector issues feed the Action Plan (one task per problem type, not per element).
- The Word/PDF audit report gets a "Page quality" section with screenshots.
- The client portal shows the results read-only.
- Re-inspect and a before/after comparison per page.

### Phase 4: No-access extras

- Indexation check without Search Console (`site:` search per URL).
- Titles Google rewrote (SERP title vs page title).
- Keyword cannibalisation from tracked rankings.
- Wayback Machine history (lost pages, past titles).
- Public Google Business Profile data versus local competitors.

---

## Data model (Phase 1)

`page_inspections` (tenant table, RLS like `lighthouse_page_scans`): `id`, `organization_id`, `project_id`, `batch_id`, `url`, `status` (`ok` | `error`), `error_message`, `score` smallint, `category_scores_json`, `issues_json`, `metrics_json`, `screenshot_mobile`, `screenshot_desktop` (relative file paths), `inspected_at`.

## API (Phase 1)

- `POST /api/agency/projects/:id/free-tools` `{ action: 'page_inspect', maxPages }` → 202, enqueues `page-inspect` on the crawl queue.
- `GET /api/agency/projects/:id/page-inspector` → latest batch.
- `GET /api/agency/projects/:id/page-inspector/screenshot?file=` → JPEG (agency roles; path confined to the project's folder).

## Attribution

- Impeccable, © Paul Bakaus, Apache License 2.0. Used as an unmodified CLI dependency; its rule ids are shown in "Details".
- stop-slop, © Hardik Pandya, MIT License. Writing patterns adapted in Phase 2.
- theclaymethod/unslop is not used: it has no license.
