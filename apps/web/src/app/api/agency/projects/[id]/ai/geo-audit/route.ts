import { NextResponse } from 'next/server';
import { and, desc, eq, like, ne } from 'drizzle-orm';
import { runGeoCitabilityAudit } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import {
  auditIssues,
  auditRuns,
  globalPageScrapeCache,
  projects,
} from '@seo/db/schema';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { aiJobStatusResponse, startAiJob } from '@/lib/ai-jobs';
import { latestSavedInsightResponse, saveInsight } from '@/lib/saved-insights';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const payload = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            name: projects.name,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const [latestRun] = await tx
          .select()
          .from(auditRuns)
          .where(
            and(
              eq(auditRuns.projectId, project.id),
              eq(auditRuns.status, 'completed')
            )
          )
          .orderBy(desc(auditRuns.completedAt))
          .limit(1);

        const issues = latestRun
          ? await tx
              .select({
                ruleId: auditIssues.ruleId,
                category: auditIssues.category,
                severity: auditIssues.severity,
                url: auditIssues.url,
                title: auditIssues.title,
                description: auditIssues.description,
              })
              .from(auditIssues)
              .where(
                and(
                  eq(auditIssues.auditRunId, latestRun.id),
                  ne(auditIssues.diffStatus, 'fixed')
                )
              )
              .limit(40)
          : [];

        const scrapedPages = await tx
          .select({
            url: globalPageScrapeCache.url,
            title: globalPageScrapeCache.title,
            h1TagsJson: globalPageScrapeCache.h1TagsJson,
            schemaTypesJson: globalPageScrapeCache.schemaTypesJson,
            wordCount: globalPageScrapeCache.wordCount,
            cleanMarkdown: globalPageScrapeCache.cleanMarkdown,
          })
          .from(globalPageScrapeCache)
          .where(
            like(
              globalPageScrapeCache.url,
              `https://${project.normalizedDomain}%`
            )
          )
          .limit(3);

        return { project, latestRun, issues, scrapedPages };
      }
    );

    if (!payload.latestRun) {
      return NextResponse.json(
        {
          error:
            'Run a completed site audit before running GEO citability analysis',
        },
        { status: 400 }
      );
    }

    const latestRun = payload.latestRun;
    const jobId = startAiJob(
      ctx.orgId,
      `geo-audit:${payload.project.id}`,
      async () => {
        const result = await runGeoCitabilityAudit({
          organizationId: payload.project.organizationId,
          projectId: payload.project.id,
          userId: ctx.user.id,
          contextData: {
            projectDomain: payload.project.normalizedDomain,
            brandName: payload.project.name,
            hasLlmsTxt: latestRun.hasLlmsTxt,
            geoScore: latestRun.geoScore,
            auditGeoFindings: payload.issues.filter(
              (i) =>
                i.category.toLowerCase().includes('geo') ||
                i.category.toLowerCase().includes('ai') ||
                i.ruleId.toLowerCase().includes('llms') ||
                i.ruleId.toLowerCase().includes('schema') ||
                i.severity === 'critical'
            ),
            keyPagesMarkdown: payload.scrapedPages.map((p) => ({
              url: p.url,
              title: p.title,
              h1Tags: p.h1TagsJson,
              schemaTypes: p.schemaTypesJson,
              wordCount: p.wordCount,
              markdownExcerpt: p.cleanMarkdown.slice(0, 3500),
            })),
          },
          ledgerWriter: createWebAiLedgerWriter(),
          budgetChecker: createWebAiBudgetChecker(),
        });

        const out = {
          auditRunId: latestRun.id,
          modelUsed: result.modelId,
          estimatedCostMicroUsd: result.estimatedCostMicroUsd,
          output: result.output,
        };
        // Keep the paid result so a page refresh shows it again (docs/17).
        await saveInsight(ctx, projectId, 'ai_geo_audit', '', { auditRunId: latestRun.id }, out);
        return out;
      }
    );

    return NextResponse.json({ jobId }, { status: 202 });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Polls a running AI task started by POST (keeps slow Gemini calls clear of Cloudflare's 100s limit). */
export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  // With ?job=… this polls a running task; without it, it returns the last saved result.
  if (!new URL(req.url).searchParams.get('job')) {
    const { id } = await context.params;
    return latestSavedInsightResponse(req, id, 'ai_geo_audit');
  }
  return aiJobStatusResponse(req);
}
