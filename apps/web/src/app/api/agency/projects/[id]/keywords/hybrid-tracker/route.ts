import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects, trackedKeywords } from '@seo/db/schema';
import { normalizeKeyword } from '@seo/providers';
import { loadUnlimitedGscRankExplorer, type GscRankBucket } from '@/lib/hybrid-rank-tracker';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const postHybridSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('auto_tier_striking_distance'),
    maxCount: z.number().int().min(1).max(25).default(10),
  }),
  z.object({
    action: z.literal('promote_keyword'),
    keyword: z.string().trim().min(1).max(200),
    tier: z.enum(['daily_priority', 'weekly_standard']),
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

    const url = new URL(req.url);
    const search = url.searchParams.get('search') ?? undefined;
    const rawBucket = url.searchParams.get('bucket') ?? 'all';
    const bucket = (['all', 'top3', 'page1', 'striking', 'page2plus'].includes(rawBucket)
      ? rawBucket
      : 'all') as GscRankBucket;
    const limit = Number(url.searchParams.get('limit') ?? 100);

    const data = await loadUnlimitedGscRankExplorer(ctx, projectId, {
      search,
      bucket,
      limit: Number.isFinite(limit) ? limit : 100,
    });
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
    const body = postHybridSchema.parse(await req.json());

    if (body.action === 'promote_keyword') {
      const kw = normalizeKeyword(body.keyword);
      const isPriority = body.tier === 'daily_priority';
      const trackFrequency = isPriority ? 'daily' : 'weekly';

      const saved = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        async (tx) => {
          const [project] = await tx
            .select({
              id: projects.id,
              organizationId: projects.organizationId,
              targetCountry: projects.targetCountry,
              targetLanguage: projects.targetLanguage,
            })
            .from(projects)
            .where(eq(projects.id, projectId));
          if (!project) throw new AuthError(404, 'Project not found');

          const [existing] = await tx
            .select({ id: trackedKeywords.id })
            .from(trackedKeywords)
            .where(
              and(
                eq(trackedKeywords.projectId, projectId),
                eq(trackedKeywords.normalizedKeyword, kw)
              )
            );

          if (existing) {
            const [updated] = await tx
              .update(trackedKeywords)
              .set({
                isPriority,
                trackFrequency,
                isActive: true,
              })
              .where(eq(trackedKeywords.id, existing.id))
              .returning();
            return updated;
          }

          const [inserted] = await tx
            .insert(trackedKeywords)
            .values({
              organizationId: project.organizationId,
              projectId: project.id,
              keyword: body.keyword.trim(),
              normalizedKeyword: kw,
              country: project.targetCountry,
              language: project.targetLanguage,
              device: 'desktop',
              trackFrequency,
              isPriority,
              isActive: true,
            })
            .returning();
          return inserted;
        }
      );

      return NextResponse.json({ keyword: saved, tier: body.tier });
    }

    // auto_tier_striking_distance: promote top GSC #4-#25 queries into Tier B Weekly Standard Queue
    const explorer = await loadUnlimitedGscRankExplorer(ctx, projectId, {
      bucket: 'striking',
      limit: 50,
    });
    const candidates = explorer.queries
      .filter((q) => !q.isManuallyTracked)
      .slice(0, body.maxCount);

    const added = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            targetCountry: projects.targetCountry,
            targetLanguage: projects.targetLanguage,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const inserted: string[] = [];
        for (const c of candidates) {
          const norm = normalizeKeyword(c.query);
          await tx
            .insert(trackedKeywords)
            .values({
              organizationId: project.organizationId,
              projectId: project.id,
              keyword: c.query,
              normalizedKeyword: norm,
              country: project.targetCountry,
              language: project.targetLanguage,
              device: 'desktop',
              trackFrequency: 'weekly',
              isPriority: false,
              isActive: true,
            })
            .onConflictDoNothing();
          inserted.push(c.query);
        }
        return inserted;
      }
    );

    return NextResponse.json({
      promotedCount: added.length,
      keywords: added,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
