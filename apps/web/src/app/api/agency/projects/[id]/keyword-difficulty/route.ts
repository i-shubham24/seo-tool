import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getAdminDb, withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import { lookupKeywordDifficulty } from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const bodySchema = z.object({
  keywords: z.array(z.string().trim().min(1).max(200)).min(1).max(10),
  forceRefresh: z.boolean().optional(),
});

/**
 * Keyword difficulty from the live top 10 + open domain authority (agency roles only).
 * Each uncached keyword needs one SERP: free via OpenSERP, else ≈$0.001 Serper (budget-gated).
 */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = bodySchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx.select().from(projects).where(eq(projects.id, projectId));
        return row ?? null;
      }
    );
    if (!project) throw new AuthError(404, 'Project not found');

    const results: Record<string, { score: number; label: string; coverage: number } | null> = {};
    for (const keyword of [...new Set(body.keywords.map((k) => k.toLowerCase()))]) {
      const kd = await lookupKeywordDifficulty({
        db: getAdminDb(),
        organizationId: project.organizationId,
        projectId: project.id,
        userId: ctx.user.id,
        callerRole: ctx.role,
        forceRefresh: body.forceRefresh,
        keyword,
        country: project.targetCountry,
        language: project.targetLanguage,
      });
      results[keyword] = kd ? { score: kd.score, label: kd.label, coverage: kd.coverage } : null;
    }
    if (Object.values(results).every((r) => r === null)) {
      return NextResponse.json(
        {
          error:
            'Not enough domain-authority data for this top 10 yet. OpenPageRank is not returning scores (its free key is locked to another IP) and no Moz token is set.',
          results,
        },
        { status: 422 }
      );
    }
    return NextResponse.json({ results });
  } catch (err) {
    return handleApiError(err);
  }
}
