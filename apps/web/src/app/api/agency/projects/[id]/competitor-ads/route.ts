import { NextResponse } from 'next/server';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  globalDomainCache,
  projectCompetitors,
  projects,
} from '@seo/db/schema';
import {
  domainCacheHash,
  inspectCompetitorAds,
  normalizeDomain,
  type AdsTransparencyReport,
} from '@seo/providers';
import { loadCompetitorIntel } from '@/lib/competitor-intel';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

/** v2: v1 rows could hold Transparency Center page text reported as ads. */
const ADS_CACHE_SUFFIX = 'ads_transparency_v2';
const countrySchema = z.string().trim().regex(/^[A-Za-z]{2}$/).transform((c) => c.toUpperCase());

const scanAdsSchema = z.object({
  domain: z.string().trim().min(3).max(253),
  country: countrySchema.optional(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const state = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            normalizedDomain: projects.normalizedDomain,
            targetCountry: projects.targetCountry,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const competitors = await tx
          .select({ domain: projectCompetitors.normalizedDomain })
          .from(projectCompetitors)
          .where(eq(projectCompetitors.projectId, projectId))
          .orderBy(asc(projectCompetitors.createdAt));

        return { project, competitors };
      }
    );

    const domains = [
      state.project.normalizedDomain,
      ...state.competitors.map((c) => c.domain),
    ];
    // Read the region the scan was run for (defaults to the project's own country).
    const country = countrySchema
      .optional()
      .parse(new URL(req.url).searchParams.get('country') ?? undefined) ?? state.project.targetCountry.toUpperCase();
    const hashes = domains.map((d) => domainCacheHash(d, `${country}:${ADS_CACHE_SUFFIX}`));

    const cachedRows = hashes.length
      ? await getAdminDb()
          .select({
            normalizedDomain: globalDomainCache.normalizedDomain,
            rawPayloadJson: globalDomainCache.rawPayloadJson,
            fetchedAt: globalDomainCache.fetchedAt,
          })
          .from(globalDomainCache)
          .where(
            and(
              inArray(globalDomainCache.domainHash, hashes),
              gt(globalDomainCache.expiresAt, new Date())
            )
          )
      : [];

    const snapshots: Record<string, AdsTransparencyReport> = {};
    for (const row of cachedRows) {
      const payload = (row.rawPayloadJson as { adsTransparency?: AdsTransparencyReport } | null)
        ?.adsTransparency;
      if (payload) {
        snapshots[row.normalizedDomain] = payload;
      }
    }

    // Surface top commercial keywords by CPC from already-cached Keyword Gap ($0)
    const intel = await loadCompetitorIntel(ctx, projectId);
    const commercialKeywords = intel.gap.rows
      .filter((r) => typeof r.cpcUsd === 'number' && r.cpcUsd > 0)
      .sort((a, b) => (b.cpcUsd ?? 0) - (a.cpcUsd ?? 0))
      .slice(0, 20)
      .map((r) => ({
        keyword: r.keyword,
        cpcUsd: r.cpcUsd!,
        searchVolume: r.searchVolume,
        intent: r.intent,
        clientPosition: r.clientPosition,
      }));

    return NextResponse.json({
      domains,
      country,
      snapshots,
      commercialKeywords,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = scanAdsSchema.parse(await req.json());
    const targetDomain = normalizeDomain(body.domain);

    const allowed = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            normalizedDomain: projects.normalizedDomain,
            targetCountry: projects.targetCountry,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const comps = await tx
          .select({ domain: projectCompetitors.normalizedDomain })
          .from(projectCompetitors)
          .where(eq(projectCompetitors.projectId, projectId));

        const allowedSet = new Set([
          project.normalizedDomain,
          ...comps.map((c) => c.domain),
        ]);
        return { project, allowed: allowedSet.has(targetDomain) };
      }
    );

    if (!allowed.allowed) {
      return NextResponse.json(
        { error: 'Domain must be the project domain or an active tracked competitor.' },
        { status: 400 }
      );
    }

    const country = (body.country ?? allowed.project.targetCountry).toUpperCase();
    const report = await inspectCompetitorAds({
      domain: targetDomain,
      country,
    });

    const hash = domainCacheHash(targetDomain, `${country}:${ADS_CACHE_SUFFIX}`);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);

    await getAdminDb()
      .insert(globalDomainCache)
      .values({
        domainHash: hash,
        normalizedDomain: targetDomain,
        country,
        rawPayloadJson: { adsTransparency: report },
        provider: 'ads_transparency',
        fetchedAt: now,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: globalDomainCache.domainHash,
        set: {
          rawPayloadJson: sql`COALESCE(${globalDomainCache.rawPayloadJson}, '{}'::jsonb) || excluded.raw_payload_json`,
          fetchedAt: now,
          expiresAt,
        },
      });

    return NextResponse.json({ snapshot: report });
  } catch (err) {
    return handleApiError(err);
  }
}
