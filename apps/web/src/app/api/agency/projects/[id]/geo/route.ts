import { NextResponse } from 'next/server';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { runGeoSovStrategist } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import {
  apiUsageLedger,
  competitorPageSnapshots,
  competitorPageWatches,
  geoPromptMonitors,
  geoPromptRuns,
  projectCompetitors,
  projects,
} from '@seo/db/schema';
import {
  captureCompetitorPageSnapshot,
  evaluateGeoPrompt,
  normalizeDomain,
  validateHttpTargetUrl,
} from '@seo/providers';
import {
  createWebAiBudgetChecker,
  createWebAiLedgerWriter,
} from '@/lib/ai-web-ledger';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const geoPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add_monitor'),
    promptText: z.string().trim().min(3).max(240),
    engines: z
      .array(z.enum(['google_aio', 'gemini', 'claude', 'perplexity']))
      .min(1)
      .max(4)
      .default(['google_aio', 'gemini']),
  }),
  z.object({
    action: z.literal('run_monitors'),
    monitorIds: z.array(z.string().uuid()).optional(),
  }),
  z.object({
    action: z.literal('add_watch'),
    watchUrl: z.string().url(),
    label: z.string().trim().max(120).default('Pricing / Core Page'),
    competitorDomain: z.string().trim().max(255).optional(),
  }),
  z.object({
    action: z.literal('check_watches'),
    watchIds: z.array(z.string().uuid()).optional(),
  }),
  z.object({
    action: z.literal('analyze_sov'),
  }),
]);

const geoDeleteSchema = z.object({
  type: z.enum(['monitor', 'watch']),
  id: z.string().uuid(),
});

function computeSovSummary(
  monitors: Array<{ id: string }>,
  runs: Array<{ brandMentioned: boolean; engine: string; checkedAt: Date | string }>
) {
  const totalChecks = runs.length;
  const mentionCount = runs.filter((r) => r.brandMentioned).length;
  const shareOfVoicePct =
    totalChecks > 0 ? Math.round((mentionCount / totalChecks) * 100) : 0;

  return {
    totalMonitors: monitors.length,
    totalChecks,
    mentionCount,
    shareOfVoicePct,
  };
}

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
          .select()
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const monitors = await tx
          .select()
          .from(geoPromptMonitors)
          .where(eq(geoPromptMonitors.projectId, projectId))
          .orderBy(desc(geoPromptMonitors.createdAt));

        const runs = await tx
          .select()
          .from(geoPromptRuns)
          .where(eq(geoPromptRuns.projectId, projectId))
          .orderBy(desc(geoPromptRuns.checkedAt))
          .limit(80);

        const watches = await tx
          .select()
          .from(competitorPageWatches)
          .where(eq(competitorPageWatches.projectId, projectId))
          .orderBy(desc(competitorPageWatches.createdAt));

        const snapshots = await tx
          .select()
          .from(competitorPageSnapshots)
          .where(eq(competitorPageSnapshots.projectId, projectId))
          .orderBy(desc(competitorPageSnapshots.capturedAt))
          .limit(60);

        return {
          project,
          monitors,
          runs,
          watches,
          snapshots,
          sovSummary: computeSovSummary(monitors, runs),
        };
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
    const body = geoPostSchema.parse(await req.json());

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

        const competitors = await tx
          .select({ normalizedDomain: projectCompetitors.normalizedDomain })
          .from(projectCompetitors)
          .where(
            and(
              eq(projectCompetitors.projectId, projectId),
              eq(projectCompetitors.isActive, true)
            )
          );

        return {
          project,
          competitorDomains: competitors.map((c) => c.normalizedDomain),
        };
      }
    );

    if (body.action === 'add_monitor') {
      const [created] = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        (tx) =>
          tx
            .insert(geoPromptMonitors)
            .values({
              organizationId: tenantState.project.organizationId,
              projectId: tenantState.project.id,
              promptText: body.promptText,
              country: tenantState.project.targetCountry,
              enginesJson: body.engines,
              createdByUserId: ctx.user.id,
            })
            .onConflictDoNothing()
            .returning()
      );
      return NextResponse.json({ monitor: created ?? null }, { status: 201 });
    }

    if (body.action === 'run_monitors') {
      const monitors = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        (tx) =>
          tx
            .select()
            .from(geoPromptMonitors)
            .where(
              body.monitorIds && body.monitorIds.length > 0
                ? and(
                    eq(geoPromptMonitors.projectId, projectId),
                    inArray(geoPromptMonitors.id, body.monitorIds)
                  )
                : and(
                    eq(geoPromptMonitors.projectId, projectId),
                    eq(geoPromptMonitors.isActive, true)
                  )
            )
      );

      const newRuns = [];
      const engineErrors: Array<{ engine: string; prompt: string; error: string }> = [];
      for (const monitor of monitors.slice(0, 15)) {
        const engines = Array.isArray(monitor.enginesJson)
          ? (monitor.enginesJson as Array<'google_aio' | 'gemini' | 'claude' | 'perplexity'>)
          : (['google_aio', 'gemini'] as const);

        for (const engine of engines) {
          let checkRes: Awaited<ReturnType<typeof evaluateGeoPrompt>>;
          try {
            checkRes = await evaluateGeoPrompt({
            promptText: monitor.promptText,
            brandDomain: tenantState.project.normalizedDomain,
            brandName: tenantState.project.name,
            competitorDomains: tenantState.competitorDomains,
            country: monitor.country,
            language: tenantState.project.targetLanguage,
            engine,
          });
          } catch (err) {
            // Real call failed or engine not configured: report it, never store a fake result.
            engineErrors.push({
              engine,
              prompt: monitor.promptText,
              error: err instanceof Error ? err.message : 'Check failed',
            });
            continue;
          }

          const [saved] = await withTenantContext(
            { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
            async (tx) => {
              const [runRow] = await tx
                .insert(geoPromptRuns)
                .values({
                  organizationId: tenantState.project.organizationId,
                  projectId: tenantState.project.id,
                  monitorId: monitor.id,
                  engine: checkRes.engine,
                  brandMentioned: checkRes.brandMentioned,
                  citationUrlsJson: checkRes.citationUrls,
                  competitorMentionsJson: checkRes.competitorMentions,
                  sentiment: checkRes.sentiment,
                  excerpt: checkRes.excerpt,
                  estimatedCostMicroUsd: checkRes.estimatedCostMicroUsd,
                })
                .returning();

              await tx.insert(apiUsageLedger).values({
                organizationId: tenantState.project.organizationId,
                projectId: tenantState.project.id,
                userId: ctx.user.id,
                provider: 'geo_monitor',
                endpoint: `/geo/${checkRes.engine}`,
                queueMode: 'local',
                estimatedCostMicroUsd: checkRes.estimatedCostMicroUsd,
                cacheHit: false,
                metadataJson: { prompt: monitor.promptText },
              });

              return [runRow];
            }
          );

          if (saved) newRuns.push(saved);
        }
      }

      return NextResponse.json({ runs: newRuns, errors: engineErrors });
    }

    if (body.action === 'add_watch') {
      const safeWatchUrl = await validateHttpTargetUrl(body.watchUrl, {
        skipDnsLookup: process.env.MOCK_FREE_PROVIDERS === 'true',
      });
      const compDomain = body.competitorDomain
        ? normalizeDomain(body.competitorDomain)
        : normalizeDomain(new URL(safeWatchUrl).hostname);

      const [created] = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        (tx) =>
          tx
            .insert(competitorPageWatches)
            .values({
              organizationId: tenantState.project.organizationId,
              projectId: tenantState.project.id,
              competitorDomain: compDomain,
              watchUrl: safeWatchUrl,
              label: body.label || compDomain,
              createdByUserId: ctx.user.id,
            })
            .onConflictDoNothing()
            .returning()
      );
      return NextResponse.json({ watch: created ?? null }, { status: 201 });
    }

    if (body.action === 'check_watches') {
      const watches = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        (tx) =>
          tx
            .select()
            .from(competitorPageWatches)
            .where(
              body.watchIds && body.watchIds.length > 0
                ? and(
                    eq(competitorPageWatches.projectId, projectId),
                    inArray(competitorPageWatches.id, body.watchIds)
                  )
                : and(
                    eq(competitorPageWatches.projectId, projectId),
                    eq(competitorPageWatches.isActive, true)
                  )
            )
      );

      const newSnapshots = [];
      for (const watch of watches.slice(0, 10)) {
        const snap = await captureCompetitorPageSnapshot({
          watchUrl: watch.watchUrl,
          previousHash: watch.lastContentHash,
          previousTitle: watch.lastTitle,
          previousWordCount: watch.lastWordCount,
        });

        const [savedSnap] = await withTenantContext(
          { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
          async (tx) => {
            await tx
              .update(competitorPageWatches)
              .set({
                lastContentHash: snap.contentHash,
                lastTitle: snap.pageTitle,
                lastWordCount: snap.wordCount,
                lastCheckedAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(competitorPageWatches.id, watch.id));

            const [insertedSnap] = await tx
              .insert(competitorPageSnapshots)
              .values({
                organizationId: tenantState.project.organizationId,
                projectId: tenantState.project.id,
                watchId: watch.id,
                contentHash: snap.contentHash,
                pageTitle: snap.pageTitle,
                h1Text: snap.h1Text,
                wordCount: snap.wordCount,
                changedFromPrev: snap.changedFromPrev,
                diffSummary: snap.diffSummary,
              })
              .returning();

            await tx.insert(apiUsageLedger).values({
              organizationId: tenantState.project.organizationId,
              projectId: tenantState.project.id,
              userId: ctx.user.id,
              provider: 'change_radar',
              endpoint: '/radar/snapshot',
              queueMode: 'local',
              estimatedCostMicroUsd: 0,
              cacheHit: false,
              metadataJson: { watchUrl: watch.watchUrl },
            });

            return [insertedSnap];
          }
        );

        if (savedSnap) newSnapshots.push(savedSnap);
      }

      return NextResponse.json({ snapshots: newSnapshots });
    }

    // action === 'analyze_sov'
    const analysisContext = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const monitors = await tx
          .select()
          .from(geoPromptMonitors)
          .where(eq(geoPromptMonitors.projectId, projectId));
        const runs = await tx
          .select()
          .from(geoPromptRuns)
          .where(eq(geoPromptRuns.projectId, projectId))
          .orderBy(desc(geoPromptRuns.checkedAt))
          .limit(30);
        const shifts = await tx
          .select()
          .from(competitorPageSnapshots)
          .where(
            and(
              eq(competitorPageSnapshots.projectId, projectId),
              eq(competitorPageSnapshots.changedFromPrev, true)
            )
          )
          .orderBy(desc(competitorPageSnapshots.capturedAt))
          .limit(10);

        return { monitors, runs, shifts };
      }
    );

    const summary = computeSovSummary(analysisContext.monitors, analysisContext.runs);
    const aiRes = await runGeoSovStrategist({
      organizationId: tenantState.project.organizationId,
      projectId: tenantState.project.id,
      userId: ctx.user.id,
      contextData: {
        brandDomain: tenantState.project.normalizedDomain,
        shareOfVoicePct: summary.shareOfVoicePct,
        monitoredPrompts: analysisContext.monitors.map((m) => m.promptText),
        recentRuns: analysisContext.runs.slice(0, 20),
        competitorShifts: analysisContext.shifts.map((s) => ({
          title: s.pageTitle,
          diffSummary: s.diffSummary,
          capturedAt: s.capturedAt,
        })),
      },
      ledgerWriter: createWebAiLedgerWriter(),
      budgetChecker: createWebAiBudgetChecker(),
    });

    return NextResponse.json({
      analysis: aiRes.output,
      modelUsed: aiRes.modelId,
      estimatedCostMicroUsd: aiRes.estimatedCostMicroUsd,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = geoDeleteSchema.parse(await req.json());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        if (body.type === 'monitor') {
          await tx
            .delete(geoPromptMonitors)
            .where(
              and(
                eq(geoPromptMonitors.id, body.id),
                eq(geoPromptMonitors.projectId, projectId)
              )
            );
        } else {
          await tx
            .delete(competitorPageWatches)
            .where(
              and(
                eq(competitorPageWatches.id, body.id),
                eq(competitorPageWatches.projectId, projectId)
              )
            );
        }
      }
    );

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
