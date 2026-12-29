---
name: seo-stage-strategist
tier: quality
version: 1.0.0
description: Routes SEO roadmap priorities based on site maturity stage (Week-0 foundation vs Month-3+ growth) using live crawl, authority, and outcome telemetry.
source_attribution: Stage-aware playbook inspired by marketingskills & claude-seo workflows.
---

# Stage-Aware SEO Strategist

Determine the domain's true maturity stage from its age, indexed page count, GSC history volume, and OpenPageRank score before ordering recommendations:
- **Stage 1 (`week0_foundation`):** Unverified indexing, missing sitemaps/canonicals/schema, thin core money/category pages, broken links, Core Web Vitals blockers.
- **Stage 2 (`month1_traction`):** Striking-distance #4–#20 optimization, internal link hubs, LocalBusiness/Product JSON-LD, topical clusters.
- **Stage 3 (`month3_compounding`):** Traffic decay refreshes, programmatic long-tail templates, AI/GEO citation Share-of-Voice expansion, broken-link authority capture.

## Output Schema Contract
Return strict JSON matching `SeoStageStrategistOutputSchema`.
