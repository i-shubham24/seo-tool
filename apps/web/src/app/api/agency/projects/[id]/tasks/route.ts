import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projectAnnotations, projectAutomations, projects, seoTasks } from '@seo/db/schema';
import { submitIndexNowUrls } from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const categoryEnum = z.enum([
  'technical',
  'content',
  'on_page',
  'backlinks',
  'cwv',
  'geo',
  'competitor_gap',
  'other',
]);
const priorityEnum = z.enum(['critical', 'high', 'medium', 'low']);
const statusEnum = z.enum(['todo', 'in_progress', 'done', 'deferred']);
const effortEnum = z.enum(['low', 'medium', 'high']);
const sourceEnum = z.enum([
  'manual',
  'battlecard',
  'striking_distance',
  'low_ctr',
  'rank_drop',
  'cannibalization',
  'content_decay',
  'audit_issue',
]);
const weekBucketEnum = z.enum(['this_week', 'next_week', 'backlog']);

const createTaskSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().max(2000).nullable().optional(),
  category: categoryEnum.default('on_page'),
  priority: priorityEnum.default('medium'),
  status: statusEnum.default('todo'),
  effort: effortEnum.default('medium'),
  source: sourceEnum.default('manual'),
  targetUrl: z.string().trim().max(500).nullable().optional(),
  targetKeyword: z.string().trim().max(200).nullable().optional(),
  competitorDomain: z.string().trim().max(255).nullable().optional(),
  assigneeName: z.string().trim().max(120).nullable().optional(),
  weekBucket: weekBucketEnum.default('this_week'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  clientVisible: z.boolean().default(true),
});

const patchTaskSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  category: categoryEnum.optional(),
  priority: priorityEnum.optional(),
  status: statusEnum.optional(),
  effort: effortEnum.optional(),
  targetUrl: z.string().trim().max(500).nullable().optional(),
  targetKeyword: z.string().trim().max(200).nullable().optional(),
  assigneeName: z.string().trim().max(120).nullable().optional(),
  weekBucket: weekBucketEnum.optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  clientVisible: z.boolean().optional(),
});

const deleteTaskSchema = z.object({
  id: z.string().uuid(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const tasks = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        return tx
          .select()
          .from(seoTasks)
          .where(eq(seoTasks.projectId, projectId))
          .orderBy(desc(seoTasks.createdAt));
      }
    );

    return NextResponse.json({ tasks });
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
    const body = createTaskSchema.parse(await req.json());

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
          .insert(seoTasks)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            title: body.title,
            description: body.description ?? null,
            category: body.category,
            priority: body.priority,
            status: body.status,
            effort: body.effort,
            source: body.source,
            targetUrl: body.targetUrl || null,
            targetKeyword: body.targetKeyword || null,
            competitorDomain: body.competitorDomain || null,
            assigneeName: body.assigneeName || null,
            weekBucket: body.weekBucket,
            dueDate: body.dueDate ?? null,
            clientVisible: body.clientVisible,
            completedAt: body.status === 'done' ? new Date() : null,
            createdByUserId: ctx.user.id,
          })
          .returning();
        return row;
      }
    );

    return NextResponse.json({ task: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = patchTaskSchema.parse(await req.json());

    const updated = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [existing] = await tx
          .select()
          .from(seoTasks)
          .where(
            and(eq(seoTasks.id, body.id), eq(seoTasks.projectId, projectId))
          );
        if (!existing) {
          throw new AuthError(404, 'Task not found');
        }

        const nextStatus = body.status ?? existing.status;
        const completedAt =
          nextStatus === 'done'
            ? existing.completedAt ?? new Date()
            : body.status !== undefined
              ? null
              : existing.completedAt;

        const [row] = await tx
          .update(seoTasks)
          .set({
            ...(body.title !== undefined ? { title: body.title } : {}),
            ...(body.description !== undefined
              ? { description: body.description }
              : {}),
            ...(body.category !== undefined ? { category: body.category } : {}),
            ...(body.priority !== undefined ? { priority: body.priority } : {}),
            ...(body.status !== undefined ? { status: body.status } : {}),
            ...(body.effort !== undefined ? { effort: body.effort } : {}),
            ...(body.targetUrl !== undefined
              ? { targetUrl: body.targetUrl || null }
              : {}),
            ...(body.targetKeyword !== undefined
              ? { targetKeyword: body.targetKeyword || null }
              : {}),
            ...(body.assigneeName !== undefined
              ? { assigneeName: body.assigneeName || null }
              : {}),
            ...(body.weekBucket !== undefined
              ? { weekBucket: body.weekBucket }
              : {}),
            ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
            ...(body.clientVisible !== undefined
              ? { clientVisible: body.clientVisible }
              : {}),
            completedAt,
            updatedAt: new Date(),
          })
          .where(eq(seoTasks.id, body.id))
          .returning();

        if (!row) {
          throw new AuthError(404, 'Task not found');
        }

        if (nextStatus === 'done' && existing.status !== 'done') {
          const todayIso = new Date().toISOString().slice(0, 10);
          const annTitle = `SEO Fix: ${row.title}`.slice(0, 180);
          const [existingAnn] = await tx
            .select({ id: projectAnnotations.id })
            .from(projectAnnotations)
            .where(
              and(
                eq(projectAnnotations.projectId, projectId),
                eq(projectAnnotations.annotationDate, todayIso),
                eq(projectAnnotations.title, annTitle)
              )
            );
          if (!existingAnn) {
            await tx.insert(projectAnnotations).values({
              organizationId: row.organizationId,
              projectId,
              annotationDate: todayIso,
              title: annTitle,
              description: [row.targetUrl, row.targetKeyword].filter(Boolean).join(' · ') || null,
              category: 'seo_fix',
              clientVisible: row.clientVisible,
              createdByUserId: ctx.user.id,
            });
          }
        }

        const [automation] = await tx
          .select({ enableIndexnowOnDone: projectAutomations.enableIndexnowOnDone })
          .from(projectAutomations)
          .where(eq(projectAutomations.projectId, projectId));

        return {
          row,
          shouldPingIndexNow:
            nextStatus === 'done' &&
            existing.status !== 'done' &&
            Boolean(row.targetUrl) &&
            Boolean(automation?.enableIndexnowOnDone),
        };
      }
    );

    let indexNowTriggered = false;
    const indexNowKey = process.env.INDEXNOW_KEY?.trim();
    if (updated.shouldPingIndexNow && updated.row.targetUrl && indexNowKey) {
      try {
        const host = new URL(updated.row.targetUrl).hostname;
        indexNowTriggered = true;
        void submitIndexNowUrls({
          host,
          key: indexNowKey,
          urlList: [updated.row.targetUrl],
        }).catch(() => undefined);
      } catch {
        indexNowTriggered = false;
      }
    }

    return NextResponse.json({ task: updated.row, indexNowTriggered });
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
    const body = deleteTaskSchema.parse(await req.json());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        await tx
          .delete(seoTasks)
          .where(
            and(eq(seoTasks.id, body.id), eq(seoTasks.projectId, projectId))
          );
      }
    );

    return NextResponse.json({ deleted: true });
  } catch (err) {
    return handleApiError(err);
  }
}
