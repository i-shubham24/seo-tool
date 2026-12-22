import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { runCrawlBudgetSurgeon } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import {
  apiUsageLedger,
  botLogAnalyses,
  bulkCwvSnapshots,
  projects,
} from '@seo/db/schema';
import {
  parseBotAccessLogs,
  runBulkTemplateCwvScan,
} from '@seo/providers';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const cwvLogsPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('run_bulk_cwv'),
    urls: z.array(z.string().url()).max(10).optional(),
    strategy: z.enum(['mobile', 'desktop']).default('mobile'),
    maxUrls: z.number().int().min(1).max(10).default(5),
  }),
  z.object({
    action: z.literal('analyze_logs'),
    logContent: z.string().max(512_000).optional(),
    useSampleLog: z.boolean().default(false),
  }),
  z.object({
    action: z.literal('ai_crawl_budget_plan'),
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

        const cwvSnapshots = await tx
          .select()
          .from(bulkCwvSnapshots)
          .where(eq(bulkCwvSnapshots.projectId, projectId))
          .orderBy(desc(bulkCwvSnapshots.checkedAt))
          .limit(30);

        const logAnalyses = await tx
          .select()
          .from(botLogAnalyses)
          .where(eq(botLogAnalyses.projectId, projectId))
          .orderBy(desc(botLogAnalyses.analyzedAt))
          .limit(10);

        return { cwvSnapshots, logAnalyses };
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
    const body = cwvLogsPostSchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select()
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    if (body.action === 'run_bulk_cwv') {
      const results = await runBulkTemplateCwvScan({
        domain: project.normalizedDomain,
        urls: body.urls,
        strategy: body.strategy,
        maxUrls: body.maxUrls,
      });

      const saved = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          const inserted = [];
          for (const r of results) {
            const [row] = await tx
              .insert(bulkCwvSnapshots)
              .values({
                organizationId: project.organizationId,
                projectId: project.id,
                url: r.url,
                templateGroup: r.templateGroup,
                strategy: r.strategy,
                performanceScore: r.performanceScore,
                lcpMs: r.lcpMs,
                inpMs: r.inpMs,
                cls: r.cls,
                ttfbMs: r.ttfbMs,
                source: r.source,
              })
              .returning();
            if (row) inserted.push(row);
          }

          await tx.insert(apiUsageLedger).values({
            organizationId: project.organizationId,
            projectId: project.id,
            userId: ctx.user.id,
            provider: 'cwv_scanner',
            endpoint: '/pagespeed/bulk-templates',
            queueMode: 'local',
            estimatedCostMicroUsd: 0,
            cacheHit: false,
            metadataJson: { templatesScanned: results.length, strategy: body.strategy },
          });

          return inserted;
        }
      );

      return NextResponse.json({ cwvSnapshots: saved }, { status: 201 });
    }

    if (body.action === 'analyze_logs') {
      // Real server logs only: sample logs would be stored as if they were the client's traffic.
      if (body.useSampleLog) {
        return NextResponse.json(
          { error: 'Sample logs are disabled. Paste real server access logs (Nginx, Apache or Caddy).' },
          { status: 400 }
        );
      }
      const rawLog = (body.logContent ?? '').trim();

      if (!rawLog) {
        return NextResponse.json(
          { error: 'Paste server access logs (Nginx, Apache or Caddy) to analyze crawler activity.' },
          { status: 400 }
        );
      }

      const parsed = parseBotAccessLogs(rawLog);

      const [saved] = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          const [row] = await tx
            .insert(botLogAnalyses)
            .values({
              organizationId: project.organizationId,
              projectId: project.id,
              logFormat: parsed.logFormat,
              totalLines: parsed.totalLines,
              botRequestsCount: parsed.botRequestsCount,
              searchBotHitsJson: parsed.searchBotHits,
              aiBotHitsJson: parsed.aiBotHits,
              statusBreakdownJson: parsed.statusBreakdown,
              wastedCrawlPct: String(parsed.wastedCrawlPct),
              topWastedPathsJson: parsed.topWastedPaths,
              topCrawledPathsJson: parsed.topCrawledPaths,
              analyzedByUserId: ctx.user.id,
            })
            .returning();

          await tx.insert(apiUsageLedger).values({
            organizationId: project.organizationId,
            projectId: project.id,
            userId: ctx.user.id,
            provider: 'log_analyzer',
            endpoint: '/logs/bot-crawl-budget',
            queueMode: 'local',
            estimatedCostMicroUsd: 0,
            cacheHit: false,
            metadataJson: {
              totalLines: parsed.totalLines,
              botRequests: parsed.botRequestsCount,
            },
          });

          return [row];
        }
      );

      return NextResponse.json({ logAnalysis: saved }, { status: 201 });
    }

    // action === 'ai_crawl_budget_plan'
    const latestData = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [latestLog] = await tx
          .select()
          .from(botLogAnalyses)
          .where(eq(botLogAnalyses.projectId, projectId))
          .orderBy(desc(botLogAnalyses.analyzedAt))
          .limit(1);
        const recentCwv = await tx
          .select()
          .from(bulkCwvSnapshots)
          .where(eq(bulkCwvSnapshots.projectId, projectId))
          .orderBy(desc(bulkCwvSnapshots.checkedAt))
          .limit(10);
        return { latestLog: latestLog ?? null, recentCwv };
      }
    );

    if (!latestData.latestLog && latestData.recentCwv.length === 0) {
      return NextResponse.json(
        { error: 'Run a Bulk Template CWV scan or Bot Log analysis first' },
        { status: 400 }
      );
    }

    const aiRes = await runCrawlBudgetSurgeon({
      organizationId: project.organizationId,
      projectId: project.id,
      userId: ctx.user.id,
      contextData: {
        domain: project.normalizedDomain,
        latestBotLog: latestData.latestLog,
        templateCwv: latestData.recentCwv,
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker: createWebAiBudgetChecker(),
    });

    return NextResponse.json({
      plan: aiRes.output,
      modelUsed: aiRes.modelId,
      estimatedCostMicroUsd: aiRes.estimatedCostMicroUsd,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
