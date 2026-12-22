import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects, trackedKeywords } from '@seo/db/schema';
import { parseBulkKeywords } from '@/lib/csv';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { normalizeKeyword, uuidParamSchema } from '@/lib/schemas';

const importKeywordsSchema = z.object({
  rawText: z.string().min(2).max(100_000),
  country: z.string().length(2).toUpperCase().optional(),
  language: z.string().min(2).max(10).toLowerCase().optional(),
  device: z.enum(['desktop', 'mobile']).default('desktop'),
  trackFrequency: z.enum(['daily', 'weekly', 'monthly']).default('weekly'),
  isPriority: z.boolean().default(false),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = importKeywordsSchema.parse(await req.json());

    const keywords = parseBulkKeywords(body.rawText, 500);
    if (keywords.length === 0) {
      throw new AuthError(404, 'No valid keywords found in uploaded text');
    }

    const insertedCount = await withTenantContext(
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
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const country = body.country ?? project.targetCountry;
        const language = body.language ?? project.targetLanguage;

        const values = keywords.map((kw) => ({
          organizationId: project.organizationId,
          projectId,
          keyword: kw,
          normalizedKeyword: normalizeKeyword(kw),
          country,
          language,
          device: body.device,
          trackFrequency: body.trackFrequency,
          maxDepth: 20,
          isPriority: body.isPriority,
        }));

        const inserted = await tx
          .insert(trackedKeywords)
          .values(values)
          .onConflictDoNothing()
          .returning({ id: trackedKeywords.id });

        return inserted.length;
      }
    );

    return NextResponse.json(
      {
        parsedCount: keywords.length,
        insertedCount,
        skippedDuplicates: keywords.length - insertedCount,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
