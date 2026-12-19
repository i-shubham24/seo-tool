import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projectCompetitors, projects, seoTasks } from '@seo/db/schema';
import { fetchOnPageSnapshot } from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const decayRefreshSchema = z.object({
  pageUrl: z.string().url(),
  clickDelta: z.number().optional(),
});

/**
 * One-click Content Refresh & Decay Auto-Brief:
 * Fetches live on-page snapshot vs top active competitor (SSRF-safe $0) and creates
 * an actionable sprint task in `next_week` with concrete refresh recommendations.
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = decayRefreshSchema.parse(await req.json());

    const { project, topCompetitor } = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [proj] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!proj) throw new AuthError(404, 'Project not found');

        const [comp] = await tx
          .select({ normalizedDomain: projectCompetitors.normalizedDomain })
          .from(projectCompetitors)
          .where(eq(projectCompetitors.projectId, projectId))
          .limit(1);

        return { project: proj, topCompetitor: comp?.normalizedDomain ?? null };
      }
    );

    const [pageSnap, compSnap] = await Promise.all([
      fetchOnPageSnapshot(body.pageUrl),
      topCompetitor ? fetchOnPageSnapshot(`https://${topCompetitor}/`) : Promise.resolve(null),
    ]);

    const actions: string[] = [];
    if (!pageSnap.metaDescription) {
      actions.push('Add a compelling meta description (140–160 chars) targeting primary search intent.');
    }
    if (pageSnap.h1Count === 0) {
      actions.push('Add one clear keyword-aligned H1 heading.');
    }
    if (compSnap && compSnap.wordCount > pageSnap.wordCount + 150) {
      actions.push(
        `Expand content depth (${pageSnap.wordCount} words vs ${compSnap.wordCount} words on ${topCompetitor}).`
      );
    }
    if (pageSnap.imagesMissingAltCount > 0) {
      actions.push(`Add descriptive alt text to ${pageSnap.imagesMissingAltCount} image(s).`);
    }
    const missingSchemas = (compSnap?.jsonLdTypes ?? []).filter(
      (t) => !pageSnap.jsonLdTypes.includes(t)
    );
    if (missingSchemas.length > 0) {
      actions.push(`Add missing JSON-LD schema: ${missingSchemas.slice(0, 4).join(', ')}.`);
    }
    if (actions.length === 0) {
      actions.push('Refresh title/H2s, update stats/date signals, and strengthen 2–3 internal links pointing here.');
    }

    const pathname = new URL(body.pageUrl).pathname || '/';
    const title = `Refresh declining page ${pathname}`.slice(0, 180);
    const description = [
      body.clickDelta !== undefined ? `Detected click drop: ${body.clickDelta} clicks (28d).` : '',
      `Current snapshot: ${pageSnap.wordCount} words, ${pageSnap.h1Count} H1, ${pageSnap.jsonLdTypes.length} JSON-LD type(s).`,
      'Recommended refresh checklist:',
      ...actions.map((a) => `- ${a}`),
    ]
      .filter(Boolean)
      .join('\n');

    const createdTask = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [task] = await tx
          .insert(seoTasks)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            title,
            description,
            category: 'content',
            priority: 'high',
            status: 'todo',
            effort: 'medium',
            source: 'content_decay',
            targetUrl: body.pageUrl,
            competitorDomain: topCompetitor,
            weekBucket: 'next_week',
            clientVisible: true,
            createdByUserId: ctx.user.id,
          })
          .returning();
        return task;
      }
    );

    return NextResponse.json(
      { task: createdTask, checklist: actions },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
