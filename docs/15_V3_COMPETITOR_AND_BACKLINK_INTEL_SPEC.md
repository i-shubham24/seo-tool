# 15 — Competitor analysis page and advanced backlinks

## Goal
Give agency staff Semrush/Ahrefs-style competitor and backlink research inside the tool:
- A dedicated **Competitors** item in the project sidebar (page `/agency/projects/{id}/competitor-analysis`).
- A much deeper **Backlinks** page: full link profile, trends, new/lost links, anchors,
  top linked pages, competitor comparison and link opportunities.

Agency-only. Nothing here is shown in the client portal (publish snapshots are unchanged).

## Cost rules (AGENTS.md waterfall)
1. **Global cache first** — table `global_intel_cache` (shared across orgs, outside RLS, 30-day TTL).
   Opening either page reads only the cache and stored data: **$0**.
2. **Free sources** — rank tracking SERPs (OpenSERP), OpenPageRank, Common Crawl.
3. **Paid** — DataForSEO Labs and Backlinks *Live* endpoints, only when an agency user presses a
   refresh button, after the org budget check (`runWithWaterfall`). Never scheduled (these
   endpoints exist only in Live mode, which AGENTS.md forbids for scheduled/bulk jobs).
   Client roles are refused by the waterfall's role guard (hard $0).

Account prices (from DataForSEO `user_data`, Dec 2026):
| API | Per request | Per row |
|---|---|---|
| Labs (competitors_domain, domain_rank_overview, relevant_pages, domain_intersection) | $0.012 | $0.00012 |
| Labs historical_rank_overview | $0.12 | $0.0012 |
| Backlinks (all endpoints used) | $0.024 | $0.000036 |

The ledger records the `cost` DataForSEO returns; estimates are only for the budget pre-check.

## Competitors page
| Section | Source | Cost per press |
|---|---|---|
| Competitor set: add/remove (moved here from Keywords), suggestions | Free: domains that appear most in your tracked keywords' top 10. Paid: Labs `competitors_domain` (20 rows) | ~$0.015 |
| Head-to-head table: est. organic traffic, keywords, top-3 / top-10 counts, traffic value, movement, authority (OpenPageRank), referring domains (from backlinks cache), share of voice | Labs `domain_rank_overview` for you + each competitor; OPR + SoV free | ~$0.012 per domain |
| Share of voice (organic): CTR-weighted visibility per domain across tracked keywords, latest check and 30-day trend | Free: `rank_history.top_results_json` written by the SERP worker | $0 |
| Keyword gap (you vs up to 5 competitors): Missing, Weak, Strong, Untapped, Shared | Labs `domain_intersection`, per competitor one call with `intersections=true` (shared, both positions) and one with `intersections=false` (competitor ranks, you don't), 100 rows each by volume | ~$0.048 per competitor |
| Top pages of a domain: URL, est. traffic, keywords, top-3 count | Labs `relevant_pages` (50 rows) | ~$0.018 |
| 12-month traffic history of a domain | Labs `historical_rank_overview` (on demand, labelled with its price) | ~$0.135 |

Keyword gap buckets (Semrush definitions, computed from the per-competitor calls):
- **Missing**: every selected competitor ranks, you don't.
- **Untapped**: at least one competitor ranks, you don't (and not Missing).
- **Weak**: you rank, but worse than every competitor that ranks.
- **Strong**: you rank better than every competitor that ranks.
- **Shared**: you rank, and you are ahead of some competitors and behind others (anything not Weak or Strong). Each keyword lands in exactly one bucket.

## Backlinks page (new "Backlink profile" area above the existing free tools)
| Section | Endpoint | Rows |
|---|---|---|
| KPIs: domain rank (0–100), backlinks, referring domains, dofollow share, referring IPs/subnets, broken backlinks, spam score, top countries/TLDs | `backlinks/summary` | 1 |
| Trend: referring domains + backlinks per month, new vs lost | `backlinks/history` (last 12 months) | ~12 |
| Referring domains (by rank) | `backlinks/referring_domains` | 100 |
| New links (newest first, one per domain) | `backlinks/backlinks` mode `one_per_domain`, order `first_seen,desc` | 100 |
| Lost referring domains | `backlinks/referring_domains`, `backlinks_status_type=lost`, order `lost_date,desc` | 100 |
| Anchors | `backlinks/anchors` | 50 |
| Top linked pages | `backlinks/domain_pages_summary` | 50 |
| Competitor comparison (rank, referring domains, backlinks, dofollow share) | `backlinks/summary` per competitor | 1 each |
| Link opportunities: domains linking to 2+ competitors but not you | `backlinks/domain_intersection` (targets = competitors, `exclude_targets` = you) | 100 |

"Refresh profile" ≈ $0.18 for your domain; "Compare competitors" ≈ $0.024 each; "Find opportunities" ≈ $0.03.
Existing free tools (Common Crawl footprint, broken-link outreach, Bing/OPR authority) stay below.

## Data
- `global_intel_cache` (migration 0025): `intel_hash` PK = sha256(kind, target, country, language, params),
  `kind`, `target`, `country`, `language`, `params_json`, `results_json`, `provider`, `fetched_at`, `expires_at`.
  GRANT to `seo_app_user` like the other global caches. No tenant data inside.
- `rank_history.top_results_json` (JSONB, default `[]`): top 20 organic `{domain, rank}` per check,
  stored by the SERP worker for every provider path (cache, OpenSERP, DataForSEO, Serper).
  Tenant table, existing RLS applies.

## API
- `GET/POST /api/agency/projects/{id}/competitor-intel` — GET returns the page view model ($0).
  POST `{action: 'discover' | 'overview' | 'gap' | 'top_pages' | 'history', domain?, competitors?}` (Zod).
- `GET/POST /api/agency/projects/{id}/backlink-intel` — POST `{action: 'profile' | 'compare' | 'opportunities'}`.
- Both: `requireAgencyRole`; `forceRefresh` only for `agency_super_admin` (waterfall rule);
  budget errors → 402-style message, DataForSEO account errors shown in plain words.

## Verification
- Unit tests: Zod parsing of every endpoint fixture, keyword-gap bucketing, share-of-voice maths,
  routes (client roles 403, cache-only GET makes no provider call, refresh writes cache + ledger).
- Typecheck, all package tests, `next build`.
- Live: pages render for both projects with empty cache; free sections show data; refresh buttons
  report the DataForSEO account state clearly until the account is verified and funded.
