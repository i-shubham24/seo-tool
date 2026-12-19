---
trigger: model_decision
description: Rules for Drizzle ORM migrations, PostgreSQL Row-Level Security (RLS) session context (SET LOCAL), tenant isolation, and global cache tables.
---

# Database & Row-Level Security (RLS) Rules

1. **PostgreSQL 16 + Drizzle ORM Only:**
   - All schema definitions, migrations, and queries live in `/packages/db/`.
   - Never introduce Supabase clients, Supabase RLS helpers, or external hosted database wrappers.

2. **Mandatory Tenant RLS:**
   - Every tenant-scoped table MUST have `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` applied in SQL migrations.
   - Policies must restrict `SELECT`, `INSERT`, `UPDATE`, and `DELETE` using the current session's tenant/org context.

3. **Session Context via `SET LOCAL`:**
   - Every database transaction handling a tenant-scoped request MUST set the tenant/user context using `SET LOCAL` (e.g., `SET LOCAL app.current_org_id = ...`, `SET LOCAL app.current_user_role = ...`) inside a transaction block so connection pooling (pg-pool) never leaks tenant state across requests.
   - Never use `SET` (session-scoped) for tenant context.

4. **Global Cache Tables (Outside Tenant RLS):**
   - Shared global API cache tables (storing 14–30 day TTL SEO lookups from DataForSEO, Serper, OpenPageRank, etc.) intentionally live outside tenant RLS so cache hits are shared across all client organizations.
   - Never store tenant-specific PII, private GSC/GA4 tokens, or client-proprietary audit notes in global cache tables.

5. **Migration Discipline:**
   - All schema changes must be captured in versioned Drizzle SQL migrations in `/packages/db/` and verified against `/docs/03_DATABASE_SCHEMA.sql`.
