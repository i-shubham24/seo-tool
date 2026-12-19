---
trigger: model_decision
description: Rules enforcing server-side Better Auth session and role checks, strict RBAC boundaries, and prevention of cross-tenant data leaks.
---

# Security & RBAC Rules

1. **Better Auth Integration:**
   - Authentication and organization membership are managed exclusively via Better Auth (`@better-auth/drizzle-adapter` + `organization` plugin).
   - Valid roles are strictly: `agency_super_admin`, `agency_analyst`, `client_admin`, `client_viewer`.

2. **Server-Side Enforcement Only:**
   - Every Next.js API Route, Server Action, and BullMQ job producer MUST authenticate the session and verify the user's role and organization membership on the server.
   - UI hiding or disabling of buttons is never sufficient as an access control boundary.

3. **Hard $0 Client Allowance:**
   - `client_admin` and `client_viewer` are strictly read-only for SEO data (plus PDF export, and `client_admin` can invite `client_viewer`s within their own org).
   - Server handlers MUST reject any attempt by `client_admin` or `client_viewer` to trigger live paid API requests, force-refreshes, or new `SEOnaut` crawls with `403 Forbidden`.

4. **Cross-Tenant Isolation & Input Validation:**
   - Never trust client-supplied `orgId` or `projectId` without verifying membership against the authenticated Better Auth session and setting `SET LOCAL` RLS context in PostgreSQL.
   - Validate all request inputs, query parameters, and external webhook/API payloads with Zod before processing.
   - Keep `/packages/mcp` strictly read-only over project data, scoped to authorized project/org context.
