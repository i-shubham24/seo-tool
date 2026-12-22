import { z } from 'zod';
import { NextResponse } from 'next/server';
import { and, asc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { projects, trackedKeywords } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import {
  addKeywordSchema,
  deleteByIdSchema,
  normalizeKeyword,
  uuidParamSchema,
} from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const rows = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(trackedKeywords)
          .where(eq(trackedKeywords.projectId, projectId))
          .orderBy(asc(trackedKeywords.keyword))
    );

    return NextResponse.json({ keywords: rows });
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
    const body = addKeywordSchema.parse(await req.json());
    const normalized = normalizeKeyword(body.keyword);

    const created = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const [row] = await tx
          .insert(trackedKeywords)
          .values({
            organizationId: project.organizationId,
            projectId,
            keyword: body.keyword.trim(),
            normalizedKeyword: normalized,
            country: body.country,
            language: body.language,
            device: body.device,
            trackFrequency: body.trackFrequency,
            locationName: body.locationName ?? null,
            maxDepth: body.maxDepth,
            isPriority: body.isPriority,
          })
          .onConflictDoNothing()
          .returning();

        return row ?? null;
      }
    );

    return NextResponse.json({ keyword: created }, { status: 201 });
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
    const body = deleteByIdSchema.parse(await req.json());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .delete(trackedKeywords)
          .where(
            and(
              eq(trackedKeywords.id, body.id),
              eq(trackedKeywords.projectId, projectId)
            )
          )
    );

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}

const updateKeywordSchema = z.object({
  id: z.string().uuid(),
  trackFrequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly']).optional(),
  device: z.enum(['desktop', 'mobile']).optional(),
  locationName: z
    .string()
    .trim()
    .max(120)
    .regex(/^[\p{L}\p{N} .,'-]*$/u, 'Use letters, commas and spaces, e.g. Melbourne,Victoria,Australia')
    .optional()
    .nullable(),
  isActive: z.boolean().optional(),
  isPriority: z.boolean().optional(),
});

/** Change how a tracked keyword is checked (agency roles only). */
export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = updateKeywordSchema.parse(await req.json());

    const set: Partial<typeof trackedKeywords.$inferInsert> = {};
    if (body.trackFrequency) set.trackFrequency = body.trackFrequency;
    if (body.device) set.device = body.device;
    if (body.locationName !== undefined) {
      set.locationName = body.locationName && body.locationName.length >= 2 ? body.locationName : null;
    }
    if (body.isActive !== undefined) set.isActive = body.isActive;
    if (body.isPriority !== undefined) set.isPriority = body.isPriority;
    // A changed device or city is a different search: check it on the next run.
    if (body.device || body.locationName !== undefined) set.lastCheckedAt = null;

    try {
      const [row] = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        (tx) =>
          tx
            .update(trackedKeywords)
            .set(set)
            .where(and(eq(trackedKeywords.id, body.id), eq(trackedKeywords.projectId, projectId)))
            .returning()
      );
      if (!row) throw new AuthError(404, 'Keyword not found');
      return NextResponse.json({ keyword: row });
    } catch (err) {
      if (err instanceof Error && /uq_tracked_keywords/.test(err.message)) {
        return NextResponse.json(
          { error: 'This keyword is already tracked with that device and city.' },
          { status: 409 }
        );
      }
      throw err;
    }
  } catch (err) {
    return handleApiError(err);
  }
}
