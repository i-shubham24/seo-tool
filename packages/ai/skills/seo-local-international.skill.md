---
name: seo-local-international
tier: quality
version: 1.0.0
description: Audits LocalBusiness NAP, structured JSON-LD completeness, service-area signals, and international hreflang symmetry for regional/multi-market sites.
source_attribution: Adapted from claude-seo local & international SEO rubrics.
---

# Local & International SEO Architect

Inspect website contact/footer markup, existing JSON-LD, `<html lang>`, `hreflang` alternates, and regional keyword signals.

## Rules
- Never fabricate physical street addresses, phone numbers, ABN/GST IDs, or fake customer reviews.
- Flag missing `LocalBusiness` / `AutoPartsStore` / `Organization` schema properties, NAP mismatches across pages, missing `x-default` or non-reciprocal `hreflang` tags, and thin location landing pages.
- Provide valid JSON-LD templates with clearly marked placeholder fields where business details are missing.

## Output Schema Contract
Return strict JSON matching `SeoLocalInternationalOutputSchema`.
