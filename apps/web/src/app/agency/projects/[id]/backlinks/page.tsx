import { notFound } from 'next/navigation';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  backlinkOutreachProspects,
  bingBacklinkSnapshots,
  globalDomainCache,
  projectCompetitors,
  projects,
} from '@seo/db/schema';
import { domainHash } from '@seo/providers';
import { AuthError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { BacklinkEngineClient } from '@/components/backlinks/BacklinkEngineClient';
import { loadBacklinkIntel } from '@/lib/backlink-intel';

export const dynamic = 'force-dynamic';

export default async function AgencyBacklinksPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireAgencyRole();

  let state;
  try {
    state = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            name: projects.name,
            domain: projects.domain,
            normalizedDomain: projects.normalizedDomain,
            targetCountry: projects.targetCountry,
          })
          .from(projects)
          .where(eq(projects.id, parsed.data));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const competitors = await tx
          .select({
            id: projectCompetitors.id,
            normalizedDomain: projectCompetitors.normalizedDomain,
          })
          .from(projectCompetitors)
          .where(
            and(
              eq(projectCompetitors.projectId, parsed.data),
              eq(projectCompetitors.isActive, true)
            )
          )
          .orderBy(asc(projectCompetitors.normalizedDomain));

        const prospects = await tx
          .select()
          .from(backlinkOutreachProspects)
          .where(eq(backlinkOutreachProspects.projectId, parsed.data))
          .orderBy(desc(backlinkOutreachProspects.createdAt))
          .limit(60);

        const [latestBing] = await tx
          .select()
          .from(bingBacklinkSnapshots)
          .where(eq(bingBacklinkSnapshots.projectId, parsed.data))
          .orderBy(desc(bingBacklinkSnapshots.snapshotDate))
          .limit(1);

        return { project, competitors, prospects, latestBing: latestBing ?? null };
      }
    );
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  const adminDb = getAdminDb();
  const domains = [
    state.project.normalizedDomain,
    ...state.competitors.map((c) => c.normalizedDomain),
  ];
  const hashes = domains.map((d) => domainHash(d, state.project.targetCountry));
  const authorityRows =
    hashes.length > 0
      ? await adminDb
          .select()
          .from(globalDomainCache)
          .where(inArray(globalDomainCache.domainHash, hashes))
      : [];

  const intelView = await loadBacklinkIntel({
    clientDomain: state.project.normalizedDomain,
    competitors: state.competitors.map((c) => c.normalizedDomain),
  });

  return (
    <BacklinkEngineClient
      intelView={intelView}
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      project={state.project}
      competitors={state.competitors}
      initialProspects={state.prospects.map((p) => ({
        id: p.id,
        competitorDomain: p.competitorDomain,
        sourceUrl: p.sourceUrl,
        brokenUrl: p.brokenUrl,
        anchorText: p.anchorText,
        httpStatus: p.httpStatus,
        recommendedReplacementUrl: p.recommendedReplacementUrl,
        outreachSubject: p.outreachSubject,
        outreachPitch: p.outreachPitch,
        status: p.status as 'new' | 'pitched' | 'won' | 'dismissed',
        createdAt: p.createdAt.toISOString(),
      }))}
      latestBing={
        state.latestBing
          ? {
              snapshotDate: String(state.latestBing.snapshotDate),
              referringDomainsCount: state.latestBing.referringDomainsCount,
              totalLinksCount: state.latestBing.totalLinksCount,
            }
          : null
      }
      authorityRows={authorityRows.map((a) => ({
        normalizedDomain: a.normalizedDomain,
        openPageRank: a.openPageRank ? Number(a.openPageRank) : null,
        referringDomainsCount: a.referringDomainsCount,
      }))}
    />
  );
}
