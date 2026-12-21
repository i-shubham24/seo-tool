import { NextResponse } from 'next/server';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { runCompetitorBattlecard } from '@seo/ai';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  bulkCwvSnapshots,
  competitorBattlecards,
  globalDomainCache,
  gscDailyMetrics,
  projectCompetitors,
  projects,
} from '@seo/db/schema';
import {
  domainHash,
  fetchOnPageSnapshot,
  normalizeDomain,
} from '@seo/providers';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const createBattlecardSchema = z.object({
  competitorDomain: z.string().trim().min(3).max(255),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const data = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, normalizedDomain: projects.normalizedDomain })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const competitors = await tx
          .select()
          .from(projectCompetitors)
          .where(
            and(
              eq(projectCompetitors.projectId, projectId),
              eq(projectCompetitors.isActive, true)
            )
          );

        const battlecards = await tx
          .select()
          .from(competitorBattlecards)
          .where(eq(competitorBattlecards.projectId, projectId))
          .orderBy(desc(competitorBattlecards.createdAt))
          .limit(20);

        return { project, competitors, battlecards };
      }
    );

    return NextResponse.json(data);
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
    const body = createBattlecardSchema.parse(await req.json());
    const competitorNorm = normalizeDomain(body.competitorDomain);

    if (!competitorNorm) {
      return NextResponse.json(
        { error: 'Invalid competitor domain' },
        { status: 400 }
      );
    }

    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() - 28);
    const cutoffStr = cutoff.toISOString().slice(0, 10);

    const tenantState = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select()
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const cwvRows = await tx
          .select()
          .from(bulkCwvSnapshots)
          .where(eq(bulkCwvSnapshots.projectId, projectId))
          .orderBy(desc(bulkCwvSnapshots.checkedAt))
          .limit(30);

        const topGscOpportunities = await tx
          .select({
            query: gscDailyMetrics.query,
            page: gscDailyMetrics.page,
            clicks: sql<number>`SUM(${gscDailyMetrics.clicks})::int`,
            impressions: sql<number>`SUM(${gscDailyMetrics.impressions})::int`,
            avgPosition: sql<number>`ROUND(AVG(${gscDailyMetrics.avgPosition})::numeric, 1)::float`,
          })
          .from(gscDailyMetrics)
          .where(
            and(
              eq(gscDailyMetrics.projectId, projectId),
              gte(gscDailyMetrics.metricDate, cutoffStr)
            )
          )
          .groupBy(gscDailyMetrics.query, gscDailyMetrics.page)
          .orderBy(sql`SUM(${gscDailyMetrics.impressions}) DESC`)
          .limit(15);

        return { project, cwvRows, topGscOpportunities };
      }
    );

    const clientNorm = tenantState.project.normalizedDomain;
    const country = tenantState.project.targetCountry;

    // 1. Live $0 SSRF-safe On-Page Signal Comparison
    const [clientOnPage, competitorOnPage] = await Promise.all([
      fetchOnPageSnapshot(tenantState.project.domain),
      fetchOnPageSnapshot(body.competitorDomain),
    ]);

    // 2. Cached Authority Comparison (OpenPageRank — Zone B)
    const adminDb = getAdminDb();
    const hashes = [
      domainHash(clientNorm, country),
      domainHash(competitorNorm, country),
    ];
    const authRows = await adminDb
      .select()
      .from(globalDomainCache)
      .where(inArray(globalDomainCache.domainHash, hashes));

    const clientAuth = authRows.find((r) => r.normalizedDomain === clientNorm) ?? null;
    const compAuth = authRows.find((r) => r.normalizedDomain === competitorNorm) ?? null;

    // 3. Latest Mobile CWV snapshots (if scanned)
    const findCwv = (domain: string) =>
      tenantState.cwvRows.find(
        (r) => normalizeDomain(r.url) === domain && r.strategy === 'mobile'
      ) ?? null;

    const clientCwv = findCwv(clientNorm);
    const compCwv = findCwv(competitorNorm);

    const comparison = {
      clientDomain: clientNorm,
      competitorDomain: competitorNorm,
      checkedAt: new Date().toISOString(),
      authority: {
        client: {
          openPageRank: clientAuth?.openPageRank ? Number(clientAuth.openPageRank) : null,
          globalRank: clientAuth?.oprRankInteger ?? null,
          referringDomains: clientAuth?.referringDomainsCount ?? null,
        },
        competitor: {
          openPageRank: compAuth?.openPageRank ? Number(compAuth.openPageRank) : null,
          globalRank: compAuth?.oprRankInteger ?? null,
          referringDomains: compAuth?.referringDomainsCount ?? null,
        },
      },
      cwvMobile: {
        client: clientCwv
          ? {
              performanceScore: clientCwv.performanceScore,
              lcpMs: clientCwv.lcpMs,
              cls: clientCwv.cls,
              inpMs: clientCwv.inpMs,
              ttfbMs: clientCwv.ttfbMs,
            }
          : null,
        competitor: compCwv
          ? {
              performanceScore: compCwv.performanceScore,
              lcpMs: compCwv.lcpMs,
              cls: compCwv.cls,
              inpMs: compCwv.inpMs,
              ttfbMs: compCwv.ttfbMs,
            }
          : null,
      },
      onPage: {
        client: clientOnPage,
        competitor: competitorOnPage,
      },
      gscTopOpportunities: tenantState.topGscOpportunities,
    };

    // 4. Gemini AI "Why they outrank you" + Weekly Action Tasks
    const aiResult = await runCompetitorBattlecard({
      organizationId: ctx.orgId,
      projectId,
      userId: ctx.user.id,
      contextData: comparison,
      budgetChecker: createWebAiBudgetChecker(),
      ledgerWriter: createWebAiLedgerWriter(),
    });

    const [saved] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        tx
          .insert(competitorBattlecards)
          .values({
            organizationId: tenantState.project.organizationId,
            projectId,
            competitorDomain: competitorNorm,
            comparisonJson: comparison,
            aiAnalysisJson: aiResult.output,
            modelUsed: aiResult.modelId,
            createdByUserId: ctx.user.id,
          })
          .returning()
    );

    return NextResponse.json({ battlecard: saved }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
