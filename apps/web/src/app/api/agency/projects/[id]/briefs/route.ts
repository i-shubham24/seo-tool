import { NextResponse } from 'next/server';
import { toSerpUrlList } from '@/lib/serp-urls';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AiBudgetExceededError } from '@seo/ai';
import { withTenantContext } from '@seo/db';
import { contentBriefs, projects } from '@seo/db/schema';
import { ForbiddenRoleError } from '@seo/providers';
import { createWebAiBudgetChecker } from '@/lib/ai-web-ledger';
import { enqueueContentBrief } from '@/lib/queues';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const createBriefSchema = z.object({
  targetKeyword: z.string().trim().min(2).max(200),
  country: z
    .string()
    .length(2)
    .transform((v) => v.toUpperCase())
    .optional(),
  language: z
    .string()
    .min(2)
    .max(10)
    .transform((v) => v.toLowerCase())
    .optional(),
  forceRefresh: z.boolean().default(false),
});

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
          .select({
            id: projects.id,
            name: projects.name,
            domain: projects.domain,
            targetCountry: projects.targetCountry,
            targetLanguage: projects.targetLanguage,
          })
          .from(projects)
          .where(eq(projects.id, projectId));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const briefs = await tx
          .select()
          .from(contentBriefs)
          .where(eq(contentBriefs.projectId, projectId))
          .orderBy(desc(contentBriefs.createdAt));

        // Return the same shape the briefs page renders (URLs only, also for older briefs).
        return { project, briefs: briefs.map((b) => ({ ...b, serpUrlsJson: toSerpUrlList(b.serpUrlsJson) })) };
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
    const body = createBriefSchema.parse(await req.json());

    if (body.forceRefresh && ctx.role !== 'agency_super_admin') {
      throw new ForbiddenRoleError(
        'Only agency_super_admin may force-refresh cached SERP/scrape sources'
      );
    }

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            targetCountry: projects.targetCountry,
            targetLanguage: projects.targetLanguage,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    const budgetChecker = createWebAiBudgetChecker();
    const remainingMicroUsd = await budgetChecker.getRemainingMicroUsd(
      project.organizationId
    );
    const minRequiredMicroUsd = 5_000;
    if (remainingMicroUsd < minRequiredMicroUsd) {
      throw new AiBudgetExceededError(project.organizationId, remainingMicroUsd);
    }

    const jobId = await enqueueContentBrief({
      projectId: project.id,
      organizationId: project.organizationId,
      userId: ctx.user.id,
      targetKeyword: body.targetKeyword,
      country: body.country ?? project.targetCountry,
      language: body.language ?? project.targetLanguage,
      forceRefresh: body.forceRefresh,
    });

    return NextResponse.json(
      {
        status: 'queued',
        jobId,
        targetKeyword: body.targetKeyword,
      },
      { status: 202 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
