import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AiBudgetExceededError, runContentGraderEeat } from '@seo/ai';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  contentGradeReports,
  projectCompetitors,
  projects,
} from '@seo/db/schema';
import {
  fetchOnPageSnapshot,
  lookupSerpWithWaterfall,
  searchWikidataEntities,
} from '@seo/providers';
import { createWebAiBudgetChecker, createWebAiLedgerWriter } from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const contentGradeSchema = z.object({
  targetUrl: z.string().url(),
  targetKeyword: z.string().trim().min(2).max(200),
  competitorUrl: z.string().url().optional(),
  useLiveSerp: z.boolean().default(true),
});

const MAX_COMPETITORS = 5;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const reports = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(contentGradeReports)
          .where(eq(contentGradeReports.projectId, projectId))
          .orderBy(desc(contentGradeReports.createdAt))
          .limit(15)
    );

    return NextResponse.json({ reports });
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
    const body = contentGradeSchema.parse(await req.json());

    const { project, savedCompDomains } = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [proj] = await tx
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
        if (!proj) throw new AuthError(404, 'Project not found');

        const comps = await tx
          .select({ normalizedDomain: projectCompetitors.normalizedDomain })
          .from(projectCompetitors)
          .where(eq(projectCompetitors.projectId, projectId))
          .limit(MAX_COMPETITORS);

        return {
          project: proj,
          savedCompDomains: comps.map((c) => c.normalizedDomain),
        };
      }
    );

    const budgetChecker = createWebAiBudgetChecker();
    const remaining = await budgetChecker.getRemainingMicroUsd(project.organizationId);
    if (remaining < 5_000) {
      throw new AiBudgetExceededError(project.organizationId, remaining);
    }

    const clientHost = project.normalizedDomain.toLowerCase().replace(/^www\./, '');
    const isClient = (u: string) => {
      const h = hostOf(u);
      return h === clientHost || h.endsWith(`.${clientHost}`);
    };

    // Live top organic results via the cost waterfall
    // (global_serp_cache -> OpenSERP -> budget-gated, ledger-logged Serper).
    let serpUrls: string[] = [];
    let competitorSource: 'live_serp' | 'saved_competitors' | 'manual' = 'saved_competitors';
    let serpError: string | null = null;
    if (body.useLiveSerp) {
      try {
        const serp = await lookupSerpWithWaterfall({
          db: getAdminDb(),
          organizationId: project.organizationId,
          projectId: project.id,
          userId: ctx.user.id,
          callerRole: ctx.role,
          query: body.targetKeyword,
          country: project.targetCountry,
          language: project.targetLanguage,
          depth: 10,
        });
        serpUrls = serp.data.map((r) => r.url).filter((u) => !isClient(u));
      } catch (err) {
        serpError = err instanceof Error ? err.message.slice(0, 200) : 'SERP lookup failed';
      }
    }

    // Build up to 5 distinct competitor URLs (one per domain):
    // manual URL first, then live SERP, then saved competitor homepages.
    const candidates = [
      ...(body.competitorUrl ? [body.competitorUrl] : []),
      ...serpUrls,
      ...savedCompDomains.map((d) => `https://${d}/`),
    ];
    const seenHosts = new Set<string>();
    const compUrls: string[] = [];
    for (const u of candidates) {
      const h = hostOf(u);
      if (!h || seenHosts.has(h) || isClient(u)) continue;
      seenHosts.add(h);
      compUrls.push(u);
      if (compUrls.length >= MAX_COMPETITORS) break;
    }
    if (serpUrls.length > 0) competitorSource = 'live_serp';
    else if (body.competitorUrl && savedCompDomains.length === 0) competitorSource = 'manual';

    const [clientSnap, compResults, entities] = await Promise.all([
      fetchOnPageSnapshot(body.targetUrl),
      Promise.allSettled(compUrls.map((u) => fetchOnPageSnapshot(u))),
      searchWikidataEntities(body.targetKeyword, {
        language: project.targetLanguage,
        limit: 6,
      }).catch(() => []),
    ]);
    const competitorSnapshots = compResults
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof fetchOnPageSnapshot>>> =>
        r.status === 'fulfilled'
      )
      .map((r) => r.value)
      .filter((snap) => snap.reachable);
    const competitorMedianWordCount = median(
      competitorSnapshots.map((c) => c.wordCount).filter((n) => typeof n === 'number' && n > 0)
    );

    const res = await runContentGraderEeat({
      organizationId: project.organizationId,
      projectId: project.id,
      userId: ctx.user.id,
      contextData: {
        brandName: project.name,
        targetUrl: body.targetUrl,
        targetKeyword: body.targetKeyword,
        clientSnapshot: clientSnap,
        competitorSnapshots,
        competitorMedianWordCount,
        competitorSource,
        wikidataEntities: entities,
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker,
    });

    const saved = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .insert(contentGradeReports)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            targetUrl: body.targetUrl,
            targetKeyword: body.targetKeyword,
            overallScore: res.output.overallScore,
            wordCountGap: res.output.wordCountGap,
            missingEntitiesJson: res.output.missingEntities,
            missingH2Json: res.output.missingH2Subtopics,
            eeatChecklistJson: res.output.eeatChecklist,
            aiRecommendationsJson: res.output.prioritizedEdits,
            modelUsed: res.modelId,
            createdByUserId: ctx.user.id,
          })
          .returning();
        return row;
      }
    );

    return NextResponse.json(
      {
        report: saved,
        competitorsUsed: competitorSnapshots.map((c) => c.url),
        competitorSource,
        serpError,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
