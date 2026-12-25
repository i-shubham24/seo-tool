# 14 — Publish to client (frozen copy)

## Goal
The agency decides when results reach the client's login. A **Publish to client** button
(next to *Run audit* on Site Health, and on the project Overview) saves what the client may see.
The client portal shows only the latest publication, never in-progress or unreviewed data.
New audits, page checks or syncs stay agency-only until someone publishes again.

## What a publication holds
Table `client_publications` (migration 0024), one row per Publish press, newest wins:

| Field | Meaning |
|---|---|
| `audit_run_id` | The completed crawl audit shown to the client (issues, fixes, audit report are read from this run; audit runs never change after completion). |
| `page_check_batch_id` | The Page check batch shown to the client (rows are read from this batch; its screenshots are kept by the worker's pruning). |
| `snapshot_json` | Copies of data that keeps changing: `overview`, `healthSummary`, `cwvAndLogs`, `analyticsVisuals`, `proAnalytics`, `insights`, `rankings`. All built from the client's point of view (agency-only fields removed). |
| `published_by`, `published_at`, `sections` | Who, when, and which sections had data. |

## Frozen vs live in the portal
- **Frozen (from the publication):** Overview KPIs and charts, insights, pro analytics,
  rankings, Site Health summary, audit issues, fix list, audit report, performance (CWV),
  Page check (new read-only tab in the portal).
- **Still live (workflow, not analytics):** task list, approvals and comments, weekly status,
  CSV exports, and reports (reports already have their own *publish to client* switch).
- **Never shown to clients:** AI cost and model names, agency integrations, internal notes.

With no publication yet, the portal shows "Your agency has not published results for this
project yet" instead of data. Agency staff using *Client Portal Preview* see exactly the
published copy.

## Rules
- Publish is agency-only (`requireAgencyRole`), validated with Zod, RLS: clients can SELECT
  publications of projects they can read; only agency roles can INSERT.
- Publishing costs $0: it only reads stored data, never calls paid or live providers.
- Publishing while an audit or page check is still running publishes the last *completed* one.
- A Page check batch is publishable only after the worker marks it finished
  (`page_inspections.batch_completed_at`); the queue state is never trusted for this.
- The pinned audit run is the one the frozen health summary describes (one source of truth).
- Data that RLS used to hide from clients is filtered explicitly when agency staff build the
  client copy: internal chart notes (`client_visible = false`), hidden tasks, CMS publish history.
- Rankings are copied with client-safe columns only (no data-provider names or tracking settings).
- A second Publish within 30 seconds is refused (409); only the newest 20 publications per
  project are kept.
