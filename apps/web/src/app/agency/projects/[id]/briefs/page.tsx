import { notFound } from 'next/navigation';
import { desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import {
  contentBriefs,
  growthPlaybookArtifacts,
  projects,
} from '@seo/db/schema';
import { BriefsClient, type ContentBriefItem } from '@/components/briefs/BriefsClient';
import type { GrowthArtifactItem } from '@/components/briefs/GrowthPlaybookPanel';
import { AuthError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

export default async function AgencyBriefsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ keyword?: string }>;
}) {
  const { id } = await params;
  const sp = (await searchParams) ?? {};
  const initialKeyword = typeof sp.keyword === 'string' ? sp.keyword : '';
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireAgencyRole();

  let data;
  try {
    data = await withTenantContext(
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
          .where(eq(projects.id, parsed.data));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const rows = await tx
          .select()
          .from(contentBriefs)
          .where(eq(contentBriefs.projectId, project.id))
          .orderBy(desc(contentBriefs.createdAt));

        const artifactRows = await tx
          .select()
          .from(growthPlaybookArtifacts)
          .where(eq(growthPlaybookArtifacts.projectId, project.id))
          .orderBy(desc(growthPlaybookArtifacts.createdAt))
          .limit(20);

        return {
          project,
          briefs: rows.map((r) => ({
            id: r.id,
            targetKeyword: r.targetKeyword,
            country: r.country,
            language: r.language,
            serpUrlsJson: (Array.isArray(r.serpUrlsJson)
              ? r.serpUrlsJson
              : []) as string[],
            coreEeatScore: r.coreEeatScore,
            briefMarkdown: r.briefMarkdown,
            structuredBriefJson: (r.structuredBriefJson ??
              {}) as ContentBriefItem['structuredBriefJson'],
            modelUsed: r.modelUsed,
            createdAt: r.createdAt.toISOString(),
          })),
          growthArtifacts: artifactRows.map((a) => ({
            id: a.id,
            artifactType: a.artifactType as GrowthArtifactItem['artifactType'],
            targetTopic: a.targetTopic,
            outputJson: (a.outputJson as Record<string, unknown>) ?? {},
            modelUsed: a.modelUsed,
            createdAt: a.createdAt.toISOString(),
          })),
        };
      }
    );
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <BriefsClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      project={data.project}
      initialBriefs={data.briefs}
      initialKeyword={initialKeyword}
      initialGrowthArtifacts={data.growthArtifacts}
    />
  );
}
