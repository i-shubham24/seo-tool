import { NextResponse } from 'next/server';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { runKeywordClusterArchitect } from '@seo/ai';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  gscDailyMetrics,
  keywordClusters,
  projects,
  trackedKeywords,
} from '@seo/db/schema';
import {
  discoverFreeKeywords,
  normalizeKeyword,
} from '@seo/providers';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const keywordDiscoveryPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('expand'),
    seedKeyword: z.string().trim().min(1).max(200),
    includeAlphabet: z.boolean().default(true),
    includeOpenSerpRelated: z.boolean().default(true),
    maxResults: z.number().int().min(10).max(250).default(100),
    forceRefresh: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('cluster'),
    seedKeyword: z.string().trim().min(1).max(200),
    candidates: z
      .array(
        z.object({
          keyword: z.string().trim().min(1).max(200),
          modifierType: z.string().optional(),
          intent: z.string().optional(),
        })
      )
      .min(2)
      .max(120),
  }),
]);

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
          .select({ id: projects.id })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const clusters = await tx
          .select()
          .from(keywordClusters)
          .where(eq(keywordClusters.projectId, projectId))
          .orderBy(desc(keywordClusters.createdAt))
          .limit(30);

        const cutoff = new Date();
        cutoff.setUTCDate(cutoff.getUTCDate() - 30);
        const cutoffStr = cutoff.toISOString().slice(0, 10);

        const gscTopQueries = await tx
          .select({
            query: gscDailyMetrics.query,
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
          .groupBy(gscDailyMetrics.query)
          .orderBy(desc(sql`SUM(${gscDailyMetrics.impressions})`))
          .limit(40);

        return { clusters, gscTopQueries };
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
    const body = keywordDiscoveryPostSchema.parse(await req.json());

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

        const trackedRows = await tx
          .select({ normalizedKeyword: trackedKeywords.normalizedKeyword })
          .from(trackedKeywords)
          .where(eq(trackedKeywords.projectId, projectId));

        const cutoff = new Date();
        cutoff.setUTCDate(cutoff.getUTCDate() - 30);
        const cutoffStr = cutoff.toISOString().slice(0, 10);

        const gscRows = await tx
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
          .groupBy(gscDailyMetrics.query, gscDailyMetrics.page);

        return { project, trackedRows, gscRows };
      }
    );

    if (body.action === 'expand') {
      const waterfallRes = await discoverFreeKeywords({
        db: getAdminDb(),
        organizationId: tenantState.project.organizationId,
        projectId: tenantState.project.id,
        userId: ctx.user.id,
        callerRole: ctx.role,
        forceRefresh: body.forceRefresh,
        seedKeyword: body.seedKeyword,
        country: tenantState.project.targetCountry,
        language: tenantState.project.targetLanguage,
        includeAlphabet: body.includeAlphabet,
        includeOpenSerpRelated: body.includeOpenSerpRelated,
        maxResults: body.maxResults,
      });

      const trackedSet = new Set(
        tenantState.trackedRows.map((r) => r.normalizedKeyword)
      );
      const gscMap = new Map<
        string,
        { clicks: number; impressions: number; avgPosition: number }
      >();
      for (const row of tenantState.gscRows) {
        const norm = normalizeKeyword(row.query);
        const prev = gscMap.get(norm);
        if (!prev || row.impressions > prev.impressions) {
          gscMap.set(norm, {
            clicks: Number(row.clicks),
            impressions: Number(row.impressions),
            avgPosition: Number(row.avgPosition),
          });
        }
      }

      const ideas = waterfallRes.data.map((item) => ({
        ...item,
        isTracked: trackedSet.has(item.normalizedKeyword),
        gscStats: gscMap.get(item.normalizedKeyword) ?? null,
      }));

      return NextResponse.json({
        cacheHit: waterfallRes.cacheHit,
        provider: waterfallRes.provider,
        estimatedCostMicroUsd: waterfallRes.estimatedCostMicroUsd,
        fetchedAt: waterfallRes.fetchedAt,
        expiresAt: waterfallRes.expiresAt,
        ideas,
      });
    }

    // action === 'cluster'
    const existingPages = Array.from(
      new Set(tenantState.gscRows.map((r) => r.page))
    ).slice(0, 40);

    const aiRes = await runKeywordClusterArchitect({
      organizationId: tenantState.project.organizationId,
      projectId: tenantState.project.id,
      userId: ctx.user.id,
      contextData: {
        projectDomain: tenantState.project.normalizedDomain,
        seedKeyword: body.seedKeyword,
        existingPages,
        candidates: body.candidates,
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker: createWebAiBudgetChecker(),
    });

    const savedClusters = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const inserted = [];
        for (const cluster of aiRes.output.clusters) {
          const [row] = await tx
            .insert(keywordClusters)
            .values({
              organizationId: tenantState.project.organizationId,
              projectId: tenantState.project.id,
              seedKeyword: normalizeKeyword(body.seedKeyword),
              country: tenantState.project.targetCountry,
              language: tenantState.project.targetLanguage,
              clusterName: cluster.clusterName,
              primaryIntent: cluster.primaryIntent,
              pillarPageRecommendation: cluster.pillarPageRecommendation,
              keywordsJson: cluster.keywords,
              summary: aiRes.output.strategySummary,
              modelUsed: aiRes.modelId,
              createdByUserId: ctx.user.id,
            })
            .returning();
          if (row) inserted.push(row);
        }
        return inserted;
      }
    );

    return NextResponse.json(
      {
        strategySummary: aiRes.output.strategySummary,
        modelUsed: aiRes.modelId,
        estimatedCostMicroUsd: aiRes.estimatedCostMicroUsd,
        clusters: savedClusters,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
