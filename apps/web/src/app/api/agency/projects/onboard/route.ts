import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { eq, like, or, sql } from 'drizzle-orm';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  auditRuns,
  globalDomainCache,
  organization,
  projectAutomations,
  projectCompetitors,
  projects,
  sitemapWatchSnapshots,
} from '@seo/db/schema';
import {
  domainCacheHash,
  fetchAndDiffSitemap,
  fetchOpenPageRankBulk,
  lookupSerpWithWaterfall,
  normalizeDomain,
  validateHttpTargetUrl,
} from '@seo/providers';
import { maxActiveCompetitors } from '@/lib/limits';
import {
  extractCompetitorHostsFromSerp,
  onboardProjectSchema,
} from '@/lib/onboard-helpers';
import { enqueueLighthouseScan, enqueueSiteAudit } from '@/lib/queues';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { normalizeDomain as normDomainLocal } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = onboardProjectSchema.parse(await req.json());
    const normalized = normDomainLocal(body.domain);

    if (!normalized) {
      return NextResponse.json({ error: 'Invalid domain' }, { status: 400 });
    }

    const baseHttpsUrl = `https://${normalized}/`;
    const sitemapUrl = `https://${normalized}/sitemap.xml`;
    // SSRF guard before creating or crawling
    await validateHttpTargetUrl(baseHttpsUrl);

    const targetOrgId = body.newClient
      ? null
      : (body.organizationId ?? ctx.orgId);

    // 1. Create Client Org (optional) + Project + Default Autopilot Rules
    const created = await withTenantContext(
      { orgId: targetOrgId ?? ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        let orgId = targetOrgId;
        if (body.newClient) {
          const name = body.name.trim().slice(0, 120);
          const base =
            name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .slice(0, 60) || 'client';
          const taken = await tx
            .select({ slug: organization.slug })
            .from(organization)
            .where(or(eq(organization.slug, base), like(organization.slug, `${base}-%`)));
          const slug = taken.some((t) => t.slug === base)
            ? `${base}-${randomUUID().slice(0, 4)}`
            : base;
          const [org] = await tx
            .insert(organization)
            .values({
              id: randomUUID(),
              name,
              slug,
              primaryColor: '#4361EE',
              monthlyApiBudgetCents: 500,
            })
            .returning({ id: organization.id });
          orgId = org!.id;
        }

        const [project] = await tx
          .insert(projects)
          .values({
            organizationId: orgId!,
            name: body.name,
            domain: baseHttpsUrl,
            normalizedDomain: normalized,
            targetCountry: body.targetCountry,
            targetLanguage: body.targetLanguage,
          })
          .returning();

        await tx
          .insert(projectAutomations)
          .values({
            organizationId: orgId!,
            projectId: project!.id,
            enableNightlySync: true,
            enableSitemapWatcher: true,
            enableWeeklyDriftGuard: true,
            sitemapUrl,
          })
          .onConflictDoNothing();

        return project!;
      }
    );

    // 2. Discover Sitemap ($0)
    let sitemapUrlsFound = 0;
    const sitemapDiff = await fetchAndDiffSitemap({
      sitemapUrl,
      previousUrls: [],
    }).catch(() => null);

    if (sitemapDiff && sitemapDiff.totalUrls > 0) {
      sitemapUrlsFound = sitemapDiff.totalUrls;
      await withTenantContext(
        { orgId: created.organizationId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          await tx.insert(sitemapWatchSnapshots).values({
            organizationId: created.organizationId,
            projectId: created.id,
            sitemapUrl: sitemapDiff.sitemapUrl,
            totalUrls: sitemapDiff.totalUrls,
            urlsJson: sitemapDiff.urls,
            addedUrlsJson: sitemapDiff.addedUrls,
            removedUrlsJson: [],
            checkedAt: new Date(),
          });
        }
      );
    }

    // 3. Auto-discover top competitors (explicit list + free SERP on seedKeyword)
    const cap = Math.min(5, maxActiveCompetitors());
    const candidateHosts = new Set<string>();

    for (const rawComp of body.competitorDomains ?? []) {
      const n = normalizeDomain(rawComp);
      if (n && n !== normalized) candidateHosts.add(n);
    }

    if (body.discoverCompetitors && candidateHosts.size < cap) {
      const query = body.seedKeyword?.trim() || body.name.trim();
      const serpRes = await lookupSerpWithWaterfall({
        db: getAdminDb(),
        organizationId: created.organizationId,
        projectId: created.id,
        userId: ctx.user.id,
        callerRole: ctx.role,
        query,
        country: body.targetCountry,
        language: body.targetLanguage,
        depth: 20,
      }).catch(() => null);

      if (serpRes?.data) {
        const discovered = extractCompetitorHostsFromSerp(
          serpRes.data.map((r) => r.url),
          normalized,
          cap
        );
        for (const host of discovered) {
          if (candidateHosts.size >= cap) break;
          candidateHosts.add(host);
        }
      }
    }

    const competitorsAdded = Array.from(candidateHosts).slice(0, cap);
    if (competitorsAdded.length > 0) {
      await withTenantContext(
        { orgId: created.organizationId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          for (const dom of competitorsAdded) {
            await tx
              .insert(projectCompetitors)
              .values({
                organizationId: created.organizationId,
                projectId: created.id,
                competitorDomain: dom,
                normalizedDomain: dom,
              })
              .onConflictDoNothing();
          }
        }
      );
    }

    // 4. OpenPageRank Authority Baseline ($0)
    let openPageRankChecked = 0;
    const allDomains = [normalized, ...competitorsAdded];
    const oprItems = await fetchOpenPageRankBulk(allDomains).catch(() => []);
    if (oprItems.length > 0) {
      openPageRankChecked = oprItems.length;
      const adminDb = getAdminDb();
      const now = new Date();
      const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      for (const item of oprItems) {
        const dom = normalizeDomain(item.domain);
        const hash = domainCacheHash(dom, body.targetCountry);
        await adminDb
          .insert(globalDomainCache)
          .values({
            domainHash: hash,
            normalizedDomain: dom,
            country: body.targetCountry,
            openPageRank:
              item.open_page_rank !== null ? item.open_page_rank.toFixed(2) : null,
            oprRankInteger: item.rank ?? null,
            oprHistoryJson: item.history ?? [],
            referringDomainsCount: item.referring_domains ?? null,
            rawPayloadJson: { openPageRank: item },
            provider: 'openpagerank',
            fetchedAt: now,
            expiresAt: expires,
          })
          .onConflictDoUpdate({
            target: globalDomainCache.domainHash,
            set: {
              openPageRank: sql`excluded.open_page_rank`,
              oprRankInteger: sql`excluded.opr_rank_integer`,
              oprHistoryJson: sql`excluded.opr_history_json`,
              referringDomainsCount: sql`COALESCE(excluded.referring_domains_count, ${globalDomainCache.referringDomainsCount})`,
              rawPayloadJson: sql`COALESCE(${globalDomainCache.rawPayloadJson}, '{}'::jsonb) || excluded.raw_payload_json`,
              fetchedAt: now,
              expiresAt: expires,
            },
          });
      }
    }

    // 5. Queue Technical + GEO Audit & Mobile/Desktop Lighthouse ($0)
    let auditRunId: string | null = null;
    if (body.runAudit) {
      const [audit] = await withTenantContext(
        { orgId: created.organizationId, userId: ctx.user.id, role: ctx.role },
        async (tx) =>
          tx
            .insert(auditRuns)
            .values({
              organizationId: created.organizationId,
              projectId: created.id,
              engine: 'squirrelscan',
              status: 'queued',
            })
            .returning({ id: auditRuns.id })
      );
      if (audit) {
        auditRunId = audit.id;
        await enqueueSiteAudit({
          auditRunId: audit.id,
          projectId: created.id,
          organizationId: created.organizationId,
          level: 'surface',
          maxPages: 100,
          disableDiscoveryProbes: false,
        }).catch(() => undefined);
      }
    }

    let lighthouseQueued = false;
    if (body.runLighthouse) {
      await Promise.all([
        enqueueLighthouseScan({
          projectId: created.id,
          organizationId: created.organizationId,
          maxPages: 10,
          formFactor: 'mobile',
        }),
        enqueueLighthouseScan({
          projectId: created.id,
          organizationId: created.organizationId,
          maxPages: 10,
          formFactor: 'desktop',
        }),
      ])
        .then(() => {
          lighthouseQueued = true;
        })
        .catch(() => undefined);
    }

    return NextResponse.json(
      {
        project: created,
        sitemapUrlsFound,
        competitorsAdded,
        openPageRankChecked,
        auditRunId,
        lighthouseQueued,
        playbookDownloadUrl: `/api/agency/projects/${created.id}/competitor-intel/export-docx`,
      },
      { status: 201 }
    );
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === '23505') {
      return NextResponse.json(
        { error: 'A project with this domain already exists in this organization.' },
        { status: 409 }
      );
    }
    return handleApiError(err);
  }
}
