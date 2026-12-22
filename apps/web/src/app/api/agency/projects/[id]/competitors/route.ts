import { NextResponse } from 'next/server';
import { and, asc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { projectCompetitors, projects } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { maxActiveCompetitors } from '@/lib/limits';
import {
  addCompetitorSchema,
  deleteByIdSchema,
  normalizeDomain,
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
          .from(projectCompetitors)
          .where(eq(projectCompetitors.projectId, projectId))
          .orderBy(asc(projectCompetitors.competitorDomain))
    );

    return NextResponse.json({ competitors: rows, maxCompetitors: maxActiveCompetitors() });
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
    const body = addCompetitorSchema.parse(await req.json());
    const normalized = normalizeDomain(body.competitorDomain);

    if (!normalized) {
      return NextResponse.json(
        { error: 'Invalid competitor domain' },
        { status: 400 }
      );
    }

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

        const existing = await tx
          .select({ id: projectCompetitors.id })
          .from(projectCompetitors)
          .where(
            and(
              eq(projectCompetitors.projectId, projectId),
              eq(projectCompetitors.isActive, true)
            )
          );
        const limit = maxActiveCompetitors();
        if (existing.length >= limit) {
          throw new AuthError(403, `This project already tracks ${limit} competitors, the maximum. Remove one to add another.`);
        }

        const [row] = await tx
          .insert(projectCompetitors)
          .values({
            organizationId: project.organizationId,
            projectId,
            competitorDomain: body.competitorDomain.trim(),
            normalizedDomain: normalized,
          })
          .onConflictDoNothing()
          .returning();

        return row ?? null;
      }
    );

    return NextResponse.json({ competitor: created }, { status: 201 });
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
          .delete(projectCompetitors)
          .where(
            and(
              eq(projectCompetitors.id, body.id),
              eq(projectCompetitors.projectId, projectId)
            )
          )
    );

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
