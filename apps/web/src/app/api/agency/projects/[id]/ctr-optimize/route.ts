import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { AiBudgetExceededError, runCtrTitleMetaOptimizer } from '@seo/ai';
import { getAdminDb, withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import { fetchOnPageSnapshot, lookupSerpWithWaterfall } from '@seo/providers';
import { createWebAiBudgetChecker, createWebAiLedgerWriter } from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadInsights, saveInsight } from '@/lib/saved-insights';

const ctrOptimizeSchema = z.object({
  targetUrl: z.string().url(),
  targetQuery: z.string().trim().min(2).max(200),
  impressions: z.number().nonnegative().optional(),
  ctrPct: z.number().nonnegative().optional(),
  avgPosition: z.number().nonnegative().optional(),
  includeCompetitorSerp: z.boolean().default(true),
});

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

interface CompetitorSerpRow {
  rank: number;
  url: string;
  domain: string;
  title: string;
  description: string;
  isClient: boolean;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = ctrOptimizeSchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            name: projects.name,
            normalizedDomain: projects.normalizedDomain,
            targetCountry: projects.targetCountry,
            targetLanguage: projects.targetLanguage,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );
    if (!project) throw new AuthError(404, 'Project not found');

    const budgetChecker = createWebAiBudgetChecker();
    const remaining = await budgetChecker.getRemainingMicroUsd(project.organizationId);
    if (remaining < 2_000) {
      throw new AiBudgetExceededError(project.organizationId, remaining);
    }

    // Competitor SERP comparison via the 3-step waterfall:
    // global_serp_cache ($0) -> OpenSERP ($0) -> budget-gated, ledger-logged Serper.
    let competitorSerp: CompetitorSerpRow[] = [];
    let competitorSerpSource: string | null = null;
    let competitorSerpError: string | null = null;
    const serpPromise = body.includeCompetitorSerp
      ? lookupSerpWithWaterfall({
          db: getAdminDb(),
          organizationId: project.organizationId,
          projectId: project.id,
          userId: ctx.user.id,
          callerRole: ctx.role,
          query: body.targetQuery,
          country: project.targetCountry,
          language: project.targetLanguage,
          depth: 10,
        }).then(
          (r) => {
            const clientHost = project.normalizedDomain.toLowerCase().replace(/^www\./, '');
            competitorSerpSource = r.cacheHit ? `cache (${r.provider})` : r.provider;
            competitorSerp = r.data.slice(0, 10).map((row) => {
              const domain = hostOf(row.url);
              return {
                rank: row.rank,
                url: row.url,
                domain,
                title: row.title,
                description: row.description,
                isClient: domain === clientHost || domain.endsWith(`.${clientHost}`),
              };
            });
          },
          (err: unknown) => {
            competitorSerpError =
              err instanceof Error ? err.message.slice(0, 200) : 'SERP lookup failed';
          }
        )
      : Promise.resolve();

    const [liveSnap] = await Promise.all([fetchOnPageSnapshot(body.targetUrl), serpPromise]);
    const competitorRows = competitorSerp.filter((r) => !r.isClient).slice(0, 5);

    const res = await runCtrTitleMetaOptimizer({
      organizationId: project.organizationId,
      projectId: project.id,
      userId: ctx.user.id,
      contextData: {
        brandName: project.name,
        domain: project.normalizedDomain,
        country: project.targetCountry,
        url: body.targetUrl,
        targetQuery: body.targetQuery,
        impressions28d: body.impressions ?? null,
        currentCtrPct: body.ctrPct ?? null,
        avgPosition: body.avgPosition ?? null,
        currentTitle: liveSnap.title,
        currentMetaDescription: liveSnap.metaDescription,
        h1Texts: liveSnap.h1Texts.slice(0, 3),
        competitorSerpSnippets: competitorRows.map((r) => ({
          rank: r.rank,
          domain: r.domain,
          title: r.title,
          description: r.description,
        })),
        pixelLimits: {
          desktopTitlePx: 600,
          mobileTitlePx: 700,
          desktopDescriptionPx: 920,
          mobileDescriptionPx: 680,
        },
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker,
    });

    const payload = {
      currentTitle: liveSnap.title,
      currentMetaDescription: liveSnap.metaDescription,
      modelUsed: res.modelId,
      result: res.output,
      competitorSerp,
      competitorSerpSource,
      competitorSerpError,
    };
    // Keep the paid result so reopening the optimizer shows it again (docs/17).
    await saveInsight(
      ctx,
      projectId,
      'ctr_optimize',
      `${body.targetUrl}|${body.targetQuery.toLowerCase()}`,
      { targetUrl: body.targetUrl, targetQuery: body.targetQuery },
      payload
    );
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}

/** Saved CTR results for one URL (or all), newest first: `{ saved: SavedInsight[] }`. */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const url = z.string().url().max(2000).optional().parse(new URL(req.url).searchParams.get('url') ?? undefined);
    const all = await loadInsights(ctx, projectId, 'ctr_optimize', 50);
    const saved = url ? all.filter((s) => s.input.targetUrl === url) : all;
    return NextResponse.json({ saved });
  } catch (err) {
    return handleApiError(err);
  }
}
