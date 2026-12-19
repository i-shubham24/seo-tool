import { NextResponse } from 'next/server';
import { asc, desc, eq } from 'drizzle-orm';
import { projects, rankHistory, trackedKeywords } from '@seo/db/schema';
import { AuthError, getTenantDb, handleApiError } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const { run } = await getTenantDb(req);

    const data = await run(async (tx) => {
      const [project] = await tx
        .select({ id: projects.id, name: projects.name, domain: projects.domain })
        .from(projects)
        .where(eq(projects.id, projectId));

      if (!project) {
        throw new AuthError(404, 'Project not found');
      }

      const keywords = await tx
        .select()
        .from(trackedKeywords)
        .where(eq(trackedKeywords.projectId, projectId))
        .orderBy(asc(trackedKeywords.keyword));

      const history = await tx
        .select()
        .from(rankHistory)
        .where(eq(rankHistory.projectId, projectId))
        .orderBy(desc(rankHistory.checkedDate))
        .limit(200);

      return { project, keywords, history };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
