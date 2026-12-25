import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects, savedInsights } from '@seo/db/schema';
import type { SessionContext } from '@/lib/rbac';

/**
 * Saved insights (docs/17): the last result of each paid or AI action per project, so a
 * page refresh shows it again instead of asking the user to pay twice. Reads and writes go
 * through RLS (agency roles only). Running an action again overwrites its row.
 */
export const savedInsightFeatureSchema = z.enum([
  'ai_technical_fixes',
  'ai_geo_audit',
  'ctr_optimize',
  'competitor_lookup',
]);
export type SavedInsightFeature = z.infer<typeof savedInsightFeatureSchema>;

export interface SavedInsight<T = unknown> {
  inputKey: string;
  input: Record<string, unknown>;
  result: T;
  savedAt: string;
}

function tenant(ctx: SessionContext) {
  return { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role };
}

/** Stores (or replaces) the result for this project + feature + input. Never throws. */
export async function saveInsight(
  ctx: SessionContext,
  projectId: string,
  feature: SavedInsightFeature,
  inputKey: string,
  input: Record<string, unknown>,
  result: unknown
): Promise<void> {
  try {
    await withTenantContext(tenant(ctx), async (tx) => {
      const [project] = await tx
        .select({ organizationId: projects.organizationId })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      if (!project) return;
      await tx
        .insert(savedInsights)
        .values({
          organizationId: project.organizationId,
          projectId,
          feature,
          inputKey: inputKey.slice(0, 500),
          inputJson: input,
          resultJson: result as object,
          createdBy: ctx.user.id,
        })
        .onConflictDoUpdate({
          target: [savedInsights.projectId, savedInsights.feature, savedInsights.inputKey],
          set: {
            inputJson: input,
            resultJson: result as object,
            createdBy: ctx.user.id,
            createdAt: new Date(),
          },
        });
    });
  } catch (err) {
    // Saving is a convenience: the user already has the result on screen.
    console.error('saveInsight failed', feature, err instanceof Error ? err.message : err);
  }
}

/** Saved results for one feature, newest first. */
export async function loadInsights<T = unknown>(
  ctx: SessionContext,
  projectId: string,
  feature: SavedInsightFeature,
  limit = 20
): Promise<SavedInsight<T>[]> {
  const rows = await withTenantContext(tenant(ctx), (tx) =>
    tx
      .select({
        inputKey: savedInsights.inputKey,
        inputJson: savedInsights.inputJson,
        resultJson: savedInsights.resultJson,
        createdAt: savedInsights.createdAt,
      })
      .from(savedInsights)
      .where(and(eq(savedInsights.projectId, projectId), eq(savedInsights.feature, feature)))
      .orderBy(desc(savedInsights.createdAt))
      .limit(limit)
  );
  return rows.map((r) => ({
    inputKey: r.inputKey,
    input: (r.inputJson ?? {}) as Record<string, unknown>,
    result: r.resultJson as T,
    savedAt: r.createdAt.toISOString(),
  }));
}

/**
 * GET handler for "show me the last saved result": `{ saved: SavedInsight | null }`.
 * Agency roles only, project id validated, read through RLS.
 */
export async function latestSavedInsightResponse(
  req: Request,
  rawProjectId: string,
  feature: SavedInsightFeature
): Promise<Response> {
  const { NextResponse } = await import('next/server');
  const { handleApiError, requireAgencyRole } = await import('@/lib/rbac');
  const { uuidParamSchema } = await import('@/lib/schemas');
  try {
    const projectId = uuidParamSchema.parse(rawProjectId);
    const ctx = await requireAgencyRole(req);
    const [latest] = await loadInsights(ctx, projectId, feature, 1);
    return NextResponse.json({ saved: latest ?? null });
  } catch (err) {
    return handleApiError(err);
  }
}
