import { NextResponse } from 'next/server';
import { and, count, eq, or } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects, trackedKeywords } from '@seo/db/schema';
import { normalizeKeyword } from '@seo/providers';
import { loadUnlimitedGscRankExplorer, type GscRankBucket } from '@/lib/hybrid-rank-tracker';
import { maxDailyKeywords, maxTrackedKeywords } from '@/lib/limits';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const getHybridQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  bucket: z.enum(['all', 'top3', 'page1', 'striking', 'page2plus']).catch('all').default('all'),
  limit: z.coerce.number().int().min(10).max(250).catch(100).default(100),
});

/** A tracking cap was reached: answered with 409 and the message. */
class KeywordLimitError extends Error {}

/** Active keywords on the project, and how many of them are checked daily. */
async function keywordUsage(tx: Parameters<Parameters<typeof withTenantContext>[1]>[0], projectId: string) {
  const [all] = await tx
    .select({ n: count() })
    .from(trackedKeywords)
    .where(and(eq(trackedKeywords.projectId, projectId), eq(trackedKeywords.isActive, true)));
  const [daily] = await tx
    .select({ n: count() })
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.isActive, true),
        or(eq(trackedKeywords.isPriority, true), eq(trackedKeywords.trackFrequency, 'daily'))
      )
    );
  return { active: Number(all?.n ?? 0), daily: Number(daily?.n ?? 0) };
}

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

    const params = new URL(req.url).searchParams;
    const q = getHybridQuerySchema.parse({
      search: params.get('search') ?? undefined,
      bucket: params.get('bucket') ?? undefined,
      limit: params.get('limit') ?? undefined,
    });

    const data = await loadUnlimitedGscRankExplorer(ctx, projectId, {
      search: q.search,
      bucket: q.bucket as GscRankBucket,
      limit: q.limit,
    });
    return NextResponse.json(data);
  } catch (err) {
    if (err instanceof KeywordLimitError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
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

          const usage = await keywordUsage(tx, projectId);
          if (!existing && usage.active >= maxTrackedKeywords()) {
            throw new KeywordLimitError(
              `This project already tracks ${usage.active} keywords (limit ${maxTrackedKeywords()}).`
            );
          }
          if (isPriority && usage.daily >= maxDailyKeywords()) {
            throw new KeywordLimitError(
              `Daily tracking is limited to ${maxDailyKeywords()} keywords per project. Move one to weekly first.`
            );
          }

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

        const usage = await keywordUsage(tx, projectId);
        const room = Math.max(0, maxTrackedKeywords() - usage.active);
        const inserted: string[] = [];
        for (const c of candidates) {
          if (inserted.length >= room) break;
          const norm = normalizeKeyword(c.query);
          const row = await tx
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
            .onConflictDoNothing()
            .returning({ id: trackedKeywords.id });
          // Count only keywords that were really added (existing ones are skipped).
          if (row.length > 0) inserted.push(c.query);
        }
        return inserted;
      }
    );

    return NextResponse.json({
      promotedCount: added.length,
      keywords: added,
    });
  } catch (err) {
    if (err instanceof KeywordLimitError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    return handleApiError(err);
  }
}
