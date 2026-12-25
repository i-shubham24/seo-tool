# 17 — Saved Insights (paid results survive a refresh)

## Problem
Some paid or AI results lived only in browser state (or in a 15-minute in-memory job store),
so a page refresh lost them and the agency had to pay again to see them.

## Rule
Every paid or AI result stays visible until the user runs that action again. Showing a saved
result never calls a provider and costs $0.

## Design
- New tenant table `saved_insights` (migration `0026_saved_insights.sql`), one row per
  `(project_id, feature, input_key)`; running again overwrites the row (upsert).
- RLS: agency roles only (`agency_super_admin`, or `agency_analyst` within its org). Client
  roles never read or write it.
- Tenant data never goes to the global cache.
- Features saved:
  | feature | where | input_key |
  |---|---|---|
  | `ai_technical_fixes` | Site Health → AI fix priorities | `''` (latest only) |
  | `ai_geo_audit` | Site Health → GEO audit | `''` |
  | `ctr_optimize` | CTR optimizer modal | `url|query` |
  | `competitor_lookup` | Keywords page paid lookups | `mode|competitor|seed` |
- Competitors and Backlinks pages already read the shared intel cache. Pages now pass
  `includeExpired`, so data stays on screen (with its fetch date) after its TTL. Lookups still
  treat expired rows as misses, so data is re-fetched only when a user asks for it.
- Top pages and Traffic history open on a domain that has data.

## API
- `GET /ai/technical-fixes`, `GET /ai/geo-audit` without `?job=` → `{ saved }`.
- `GET /ctr-optimize?url=` → `{ saved: [...] }`.
- `GET /competitor-gap?saved=1` → `{ saved: [...] }`.
All validate the project id with Zod and require an agency role.

## Verification
Typecheck, unit tests, build; then on production: run an action, refresh, the result and its
"Saved <date>" note are still there, and no new `api_usage_ledger` row appears.
