import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projectAnnotations, projects } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { deleteByIdSchema, uuidParamSchema } from '@/lib/schemas';

const createAnnotationSchema = z.object({
  annotationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).optional(),
  category: z
    .enum(['seo_fix', 'content', 'algorithm_update', 'backlinks', 'technical', 'other'])
    .default('seo_fix'),
  clientVisible: z.boolean().default(true),
});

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
          .from(projectAnnotations)
          .where(eq(projectAnnotations.projectId, projectId))
          .orderBy(desc(projectAnnotations.annotationDate), desc(projectAnnotations.createdAt))
    );

    return NextResponse.json({ annotations: rows });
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
    const body = createAnnotationSchema.parse(await req.json());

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
          .insert(projectAnnotations)
          .values({
            organizationId: project.organizationId,
            projectId,
            annotationDate: body.annotationDate,
            title: body.title,
            description: body.description || null,
            category: body.category,
            clientVisible: body.clientVisible,
            createdByUserId: ctx.user.id,
          })
          .returning();

        return row;
      }
    );

    return NextResponse.json({ annotation: created }, { status: 201 });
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
          .delete(projectAnnotations)
          .where(
            and(
              eq(projectAnnotations.id, body.id),
              eq(projectAnnotations.projectId, projectId)
            )
          )
    );

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
