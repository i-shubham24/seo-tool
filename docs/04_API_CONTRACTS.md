# 04 — External API Contracts, Zod Schemas & Waterfall Rules

## 1. Global Provider Rules (Applies to Every Adapter in `/packages/providers`)

1. **Zero Unvalidated Payloads:** Every external HTTP response and CLI JSON stdout MUST be parsed with Zod before touching PostgreSQL or returning to the web app.
2. **Strict Waterfall Gate:** All callers go through `runWithWaterfall()` in `/packages/providers/src/waterfall.ts`:
   - Step 1: Check Zone B Global Cache (`expires_at > NOW()`). Return immediately on hit and log `cache_hit = true, estimated_cost_micro_usd = 0`.
   - Step 2: Execute Free / Self-Hosted provider where available.
   - Step 3: For paid providers (`dataforseo`, `serper`), verify caller role is `agency_super_admin` or `agency_analyst` AND `v_org_monthly_api_spend.remaining_micro_usd >= estimated_call_cost_micro_usd`. Throw `BudgetExceededError` (HTTP `402`) on shortfall.
3. **Standard Retry & Timeout Policy:**
   - Default HTTP timeout: `15_000 ms` (except Crawl4AI/OpenSERP: `45_000 ms`; SquirrelScan CLI: `600_000 ms`).
   - Retry transient `429`, `502`, `503`, `504` up to 3 times with exponential backoff (`1s`, `3s`, `9s` + jitter). Never retry `400`, `401`, `402`, `403`, or `404`.
4. **Canonical Normalization Helpers (`/packages/providers/src/normalize.ts`):**
   - `normalizeDomain(input)`: strips scheme, `www.`, path, port, and lowercases (e.g., `https://WWW.Example.com/blog` -> `example.com`).
   - `sha256Hex(parts.join(':'))`: produces 64-char hex keys matching `03_DATABASE_SCHEMA.sql`.

---

## 2. Free First-Party & Open Authority Connectors ($0 Tier)

### 2.1 Google Search Console API (`google_gsc`)
- **Endpoint:** `POST https://searchconsole.googleapis.com/webmasters/v3/sites/{encodeURIComponent(gscPropertyUri)}/searchAnalytics/query`
- **Auth:** OAuth 2.0 Bearer access token refreshed from AES-256-GCM decrypted `project_integrations.encrypted_refresh_token` (scope: `https://www.googleapis.com/auth/webmasters.readonly`).
- **Sync Strategy:**
  - Onboarding backfill: 90 days in 14-day chunks.
  - Nightly cron: trailing 4 days (`today - 5` through `today - 2`) with idempotent `ON CONFLICT (project_id, metric_date, query, page) DO UPDATE`.
  - Paginate with `rowLimit: 25000` and incrementing `startRow` until returned rows < `25000`.

```ts
// Request Contract
export const GscQueryRequestSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dimensions: z.tuple([z.literal('date'), z.literal('query'), z.literal('page')]),
  rowLimit: z.number().int().min(1).max(25000).default(25000),
  startRow: z.number().int().min(0).default(0),
  dataState: z.enum(['final', 'all']).default('all'),
});

// Response Contract
export const GscQueryResponseSchema = z.object({
  rows: z.array(z.object({
    keys: z.tuple([z.string(), z.string(), z.string()]), // [date, query, page]
    clicks: z.number(),
    impressions: z.number(),
    ctr: z.number(),
    position: z.number(),
  })).default([]),
});
```

### 2.2 Google Analytics 4 Data API (`google_ga4`)
- **Endpoint:** `POST https://analyticsdata.googleapis.com/v1beta/{ga4PropertyId}:runReport`
- **Auth:** OAuth 2.0 Bearer token (scope: `https://www.googleapis.com/auth/analytics.readonly`).
- **Request Filter:** Filter strictly to `sessionDefaultChannelGroup == "Organic Search"`.
- **Dimensions & Metrics:** Dimension `date` (`YYYYMMDD`), Metrics `sessions`, `engagedSessions`, `conversions` (or `keyEvents`), `averageSessionDuration`.

```ts
export const Ga4DailyNormalizedSchema = z.object({
  metricDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  organicSessions: z.number().int().nonnegative(),
  engagedSessions: z.number().int().nonnegative(),
  conversions: z.number().int().nonnegative(),
  avgEngagementSeconds: z.number().nonnegative(),
});
```

### 2.3 Bing Webmaster Tools API (`bing_webmaster`)
- **Endpoints:**
  - `GET https://ssl.bing.com/webmaster/api.svc/json/GetLinkCounts?siteUrl={encodedSiteUrl}&page=0`
  - `GET https://ssl.bing.com/webmaster/api.svc/json/GetKeywordStats?q={encodedQuery}&country={cc}&language={lang}`
- **Auth:** OAuth 2.0 Bearer token (preferred) or encrypted per-project `apikey` query param stored in `project_integrations`.
- **Normalized Storage:** Maps into `bing_backlink_snapshots` (counts + top 50 referring hosts JSON).

```ts
export const BingLinkCountsResponseSchema = z.object({
  d: z.object({
    TotalPages: z.number().int().nonnegative().optional(),
    Results: z.array(z.object({
      Url: z.string(),
      Count: z.number().int().nonnegative(),
    })).default([]),
  }),
});
```

### 2.4 OpenPageRank API — Keywords Everywhere (`openpagerank`)
- **Endpoints:**
  - Bulk Domain Lookup: `POST https://openpagerank.keywordseverywhere.com/v1/domains/bulk`
  - Quota Check (free, 0 credits): `GET https://openpagerank.keywordseverywhere.com/v1/usage`
- **Auth:** `Authorization: Bearer ${process.env.OPENPAGERANK_API_KEY}`
- **Operational Constraints:**
  - Free tier allows **30,000 unique domains/month**, max **100 unique domains per POST**.
  - **Static IPv4 Lock:** Free API keys reject requests from non-whitelisted IPs with HTTP `403` (`address_error`). Execute strictly inside `sync-worker` on the VPS static IP; never call from local dev machines unless using mocked fixtures.
  - Batch all active `projects.normalized_domain` + `project_competitors.normalized_domain` across all orgs into 100-domain chunks on the 1st of each month; upsert into `global_domain_cache` with a 30-day TTL.

```ts
export const OpenPageRankRequestSchema = z.object({
  domains: z.array(z.string().min(1)).min(1).max(100),
  include_history: z.boolean().default(true),
});

export const OpenPageRankItemSchema = z.object({
  domain: z.string(),
  found: z.boolean().optional(),
  open_page_rank: z.number().min(0).max(10).nullable(),
  rank: z.number().int().nullable().optional(),
  history: z.array(z.object({
    month: z.string(), // e.g. "2026-10"
    open_page_rank: z.number().nullable(),
    estimated: z.boolean().optional(),
  })).optional(),
});
```

### 2.5 PageSpeed Insights API (`pagespeed`)
- **Endpoint:** `GET https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url={encodedUrl}&strategy=mobile&category=performance&category=seo&key={PAGESPEED_API_KEY}`
- **Usage:** Triggered at the end of a site audit for the homepage + up to 5 highest-impression GSC pages (rate-limited to 1 req/sec).
- **Extracted Snapshot (`audit_runs.cwv_snapshot_json`):** `{ performanceScore, lcpMs, inpMs, cls, fcpMs, ttfbMs, strategy }`.

---

## 3. Self-Hosted Local & Sidecar Engines ($0 Compute Tier)

### 3.1 Technical & GEO Site Audit Adapter (`AuditProvider` -> `SquirrelScan` CLI)
Abstracted behind `interface AuditProvider { runAudit(input: AuditRunInput): Promise<NormalizedAuditResult>; }` so engines can be swapped without modifying workers or UI.

- **Execution Command (inside `workers` container):**
  ```bash
  NO_TELEMETRY=1 squirrel audit "https://${domain}" \
    --offline \
    --level "${level}" \
    --max-pages "${maxPages}" \
    --format json
  ```
  - Default `level`: `surface` (template-level coverage, ~100 pages) for routine weekly audits; `full` (up to 500 pages) for onboarding or manual deep runs.
  - Optional project flag: pass `--disable-discovery-probes` if a client WAF blocks `/swagger.json` or `/.well-known/*` discovery checks.
- **Exit Code Handling (CRITICAL):**
  - `0` or non-zero with valid JSON report -> parse findings.
  - `3` (blocked by WAF/bot protection), `4` (start URL redirected to another domain), `5` (unreachable) -> mark `audit_runs.status = 'failed'`, record descriptive `error_message`, DO NOT overwrite previous health score or compute false "fixed" diffs.
- **Regression Diffing Rule:**
  - Compute `fingerprint_hash = sha256(rule_id + ':' + normalizeUrl(url))` for each issue.
  - Compare against the previous `completed` `audit_run` for the same `project_id`:
    - In current only -> `diff_status = 'new'`
    - In both -> `diff_status = 'persisting'`
    - In previous only -> insert synthetic summary or increment `fixed_issues_count` (never mark skipped/unchecked rules as fixed!).

```ts
export const NormalizedAuditIssueSchema = z.object({
  ruleId: z.string(),
  category: z.string(),
  severity: z.enum(['critical', 'warning', 'info']), // Map squirrel error->critical, warning->warning, notice->info
  url: z.string(),
  title: z.string(),
  description: z.string().optional(),
  recommendation: z.string().optional(),
  fingerprintHash: z.string().length(64),
  metadata: z.record(z.unknown()).default({}),
});

export const NormalizedAuditResultSchema = z.object({
  pagesCrawled: z.number().int().nonnegative(),
  healthScore: z.number().int().min(0).max(100),
  geoScore: z.number().int().min(0).max(100).nullable(),
  orphanPagesCount: z.number().int().nonnegative().default(0),
  hasLlmsTxt: z.boolean().nullable(),
  skippedRulesCount: z.number().int().nonnegative().default(0),
  categoryScores: z.record(z.number()),
  issues: z.array(NormalizedAuditIssueSchema),
});
```

### 3.2 Self-Hosted SERP & Fast Extractor (`OpenSERP` Sidecar)
- **Base URL:** `process.env.OPENSERP_BASE_URL` (`http://openserp:7000`, internal Docker network only).
- **Endpoints:**
  1. Search SERP: `GET /google/search?text={encodedQuery}&limit={depth}&region={country}&lang={language}`
  2. Batch Clean Markdown Extract: `POST /extract/batch` (max 20 URLs per call; dead links return per-item `error` without failing batch).
- **Circuit Breaker Rules (stored in Redis):**
  - Pace requests at max 1 req / 4 seconds per worker.
  - If 3 consecutive requests return CAPTCHA, HTTP `429`, empty results, or timeout, open Redis circuit breaker key `cb:openserp:google` for **6 hours** and automatically fall back to Tier 3 (`DataForSEO Standard Queue` or `Serper.dev`) if org budget permits.

```ts
export const OpenSerpResultItemSchema = z.object({
  rank: z.number().int().positive(),
  url: z.string().url(),
  title: z.string(),
  description: z.string().optional().default(''),
});

export const OpenSerpSearchResponseSchema = z.object({
  results: z.array(OpenSerpResultItemSchema).default([]),
});
```

### 3.3 Deep Competitor Page Scraper (`Crawl4AI` Sidecar)
- **Base URL:** `process.env.CRAWL4AI_BASE_URL` (`http://crawl4ai:11235`, internal Docker network only — NEVER expose `/playground` or `/dashboard` publicly).
- **Auth Header:** `Authorization: Bearer ${process.env.CRAWL4AI_API_TOKEN}` (mandatory on all endpoints except `GET /health`).
- **Endpoint:** `POST /crawl`
- **Memory-Saving Request Payload:** Block images/fonts/media and strip nav/footer noise to keep Chromium RAM well within the 1.5 GB container limit.
- **Caching:** Upsert normalized results into `global_page_scrape_cache` with a **14-day TTL**.

```ts
export const Crawl4AiRequestSchema = z.object({
  urls: z.array(z.string().url()).min(1).max(10),
  browser_config: z.object({
    type: z.literal('BrowserConfig'),
    params: z.object({
      headless: z.literal(true),
      text_mode: z.literal(true), // Blocks images & heavy assets
    }),
  }).optional(),
  crawler_config: z.object({
    type: z.literal('CrawlerRunConfig'),
    params: z.object({
      cache_mode: z.literal('bypass'),
      word_count_threshold: z.number().default(10),
      excluded_tags: z.array(z.string()).default(['nav', 'footer', 'aside', 'script', 'style']),
    }),
  }).optional(),
});

export const NormalizedPageScrapeSchema = z.object({
  url: z.string().url(),
  title: z.string().nullable(),
  metaDescription: z.string().nullable(),
  h1Tags: z.array(z.string()),
  headings: z.array(z.object({ level: z.number().int().min(1).max(6), text: z.string() })),
  schemaTypes: z.array(z.string()),
  wordCount: z.number().int().nonnegative(),
  cleanMarkdown: z.string(),
});
```

---

## 4. Pay-As-You-Go Tier 3 Providers (Budget-Gated & Cached)

### 4.1 DataForSEO v3 Adapter (`dataforseo`)
- **Base URL Switch (CRITICAL):**
  - `DATAFORSEO_ENV !== 'live'` (default): `https://sandbox.dataforseo.com` (cost logged as `0` micro-USD in ledger, `metadata_json.sandbox = true`).
  - `DATAFORSEO_ENV === 'live'`: `https://api.dataforseo.com`.
- **Auth:** HTTP Basic (`Authorization: Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`).
- **Cost & Mode Invariants:**
  1. **SERP Rank Tracking (Async Standard Queue ONLY — 3.3x cheaper than Live):**
     - Step A: `POST /v3/serp/google/organic/task_post` (batch up to 100 tasks per POST; `depth` defaults to `20`, max `100` for onboarding).
     - Step B: BullMQ delayed job (+5 min) polls `GET /v3/serp/google/organic/tasks_ready`, then fetches `GET /v3/serp/google/organic/task_get/advanced/{taskId}`.
     - Estimated unit cost: `600` micro-USD per 10-result page (`depth: 20` = `1_200` micro-USD = `$0.0012`).
     - **HARD BAN:** Never call `/v3/serp/google/organic/live/*` from scheduled workers.
  2. **Competitor Keyword Gap & Domain Metrics (DataForSEO Labs — 30-Day Global Cache):**
     - `POST /v3/dataforseo_labs/google/domain_intersection/live` (compare client domain vs. competitor domain; limit `100` rows per call unless admin overrides).
     - `POST /v3/dataforseo_labs/google/ranked_keywords/live` (limit `100`).
     - `POST /v3/dataforseo_labs/google/keyword_suggestions/live` (limit `100`).
     - Parse exact `cost` field from DataForSEO's response envelope (`Math.round(resp.cost * 1_000_000)`) and record in `api_usage_ledger`.
  3. **Deep Backlink Gap (On-Demand Agency Analyst Only — 30-Day Global Cache):**
     - `POST /v3/backlinks/summary/live`
     - `POST /v3/backlinks/domain_intersection/live`

```ts
// Universal DataForSEO v3 Response Envelope
export const DataForSeoEnvelopeSchema = <T extends z.ZodTypeAny>(resultSchema: T) =>
  z.object({
    status_code: z.number(),
    status_message: z.string(),
    cost: z.number().nonnegative().default(0),
    tasks: z.array(z.object({
      id: z.string(),
      status_code: z.number(),
      status_message: z.string(),
      cost: z.number().nonnegative().default(0),
      result: z.array(resultSchema).nullable().optional(),
    })).default([]),
  });
```

### 4.2 Serper.dev Fallback SERP Adapter (`serper`)
- **Endpoint:** `POST https://google.serper.dev/search`
- **Headers:** `X-API-KEY: ${process.env.SERPER_API_KEY}`, `Content-Type: application/json`
- **Request Body:** `{ q: string, gl: string, hl: string, num: 10 | 20 }`
- **Usage:** Fast interactive single-keyword fallback when `OpenSERP` circuit breaker is open and analyst requests immediate Content Brief SERP discovery.
- **Estimated Cost Logging:** `1_000` micro-USD (`$0.001`) per credit consumed.

---

## 5. AI Model Router & Agent Skills Contract (`/packages/ai`)

### 5.1 Unified Gemini / Claude Router (`Vercel AI SDK`)
```ts
export type AiTier = 'fast' | 'quality';

export interface RunSkillInput<TSchema extends z.ZodTypeAny> {
  organizationId: string;
  projectId: string;
  userId?: string;
  skillName:
    | 'technical-fix-prioritizer'
    | 'geo-citability-audit'
    | 'competitor-gap-brief'
    | 'executive-monthly-report';
  tier: AiTier; // 'fast' -> Gemini Flash; 'quality' -> Claude Sonnet or Gemini Pro
  contextData: Record<string, unknown>;
  outputSchema: TSchema;
}
```
- **Model Resolution:**
  - `tier === 'fast'` reads `AI_PROVIDER_FAST` (`google` | `anthropic`) + `AI_MODEL_FAST`.
  - `tier === 'quality'` reads `AI_PROVIDER_QUALITY` (`anthropic` | `google`) + `AI_MODEL_QUALITY`.
- **Mandatory Telemetry Hook:** Every `generateObject` / `generateText` call intercepts `usage.promptTokens` and `usage.completionTokens`, calculates `estimated_cost_micro_usd` from a central pricing map in `/packages/ai/src/pricing.ts`, and writes an immutable row to `api_usage_ledger` (`queue_mode = 'llm'`).

### 5.2 Core V1 Pure-Markdown Skills (`/packages/ai/skills/*.skill.md`)
Each file contains YAML frontmatter (`name`, `tier`, `version`, `source_attribution`) plus strict pure-Markdown instructions (zero executable shell/Python code):

1. **`technical-fix-prioritizer.skill.md`** (`tier: fast`)
   - *Input:* Top 50 SquirrelScan issues + CWV snapshot + crawl diff.
   - *Zod Output:* `{ summary, quickWins: Array<{ title, impact, effort, affectedUrlsCount, fixSteps }>, criticalBlockers: Array<...> }`.
2. **`geo-citability-audit.skill.md`** (`tier: fast`)
   - *Input:* SquirrelScan GEO rules (`llms.txt`, schema entities, bot access) + Crawl4AI Markdown of homepage & top 3 service pages.
   - *Zod Output:* `{ geoReadinessScore: 0-100, citabilityStrengths, missingEntitySignals, llmsTxtDraft, actionPlan }`.
3. **`competitor-gap-brief.skill.md`** (`tier: quality`)
   - *Input:* Target keyword + Top 5–10 Crawl4AI competitor headings/word counts/entities + cached keyword metrics.
   - *Zod Output:* `{ targetWordCountRange, searchIntent, recommendedTitleTags, outlineH2H3, requiredEntities, coreEeatChecklist, uniqueAngle }`.
4. **`executive-monthly-report.skill.md`** (`tier: quality`)
   - *Input:* 30-day GSC deltas, GA4 organic sessions, OpenPageRank delta, SquirrelScan health score & fixed issues count, top 5 ranking movers.
   - *Zod Output:* `{ headline, executiveSummaryMarkdown, keyWinsBullets, nextMonthPrioritiesBullets }`.

---

## 6. Internal Web API Route Boundaries (`/apps/web/src/app/api`)

| Route Prefix | Allowed Roles | Guard Middleware |
| :--- | :--- | :--- |
| `/api/auth/[...all]` | Public / Authenticated | Better Auth handler |
| `/api/portal/*` | `client_viewer`, `client_admin`, `agency_analyst`, `agency_super_admin` | **Read-Only**; runs inside `withTenantContext()`; NEVER imports paid providers or queues |
| `/api/agency/*` | `agency_analyst`, `agency_super_admin` | Server-enforced role check (`403` for clients); may enqueue jobs & trigger waterfall within org budget |
| `/api/admin/*` | `agency_super_admin` only | Manage organizations, API budget caps, force-refresh cache overrides, and global ledger |
