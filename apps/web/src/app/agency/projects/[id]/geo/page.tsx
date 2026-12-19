import { notFound } from 'next/navigation';
import { desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import {
  competitorPageSnapshots,
  competitorPageWatches,
  geoPromptMonitors,
  geoPromptRuns,
  projects,
} from '@seo/db/schema';
import { AuthError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { GeoSovClient } from '@/components/geo/GeoSovClient';

export const dynamic = 'force-dynamic';

export default async function AgencyGeoPage({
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
          })
          .from(projects)
          .where(eq(projects.id, parsed.data));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const monitors = await tx
          .select()
          .from(geoPromptMonitors)
          .where(eq(geoPromptMonitors.projectId, parsed.data))
          .orderBy(desc(geoPromptMonitors.createdAt));

        const runs = await tx
          .select()
          .from(geoPromptRuns)
          .where(eq(geoPromptRuns.projectId, parsed.data))
          .orderBy(desc(geoPromptRuns.checkedAt))
          .limit(80);

        const watches = await tx
          .select()
          .from(competitorPageWatches)
          .where(eq(competitorPageWatches.projectId, parsed.data))
          .orderBy(desc(competitorPageWatches.createdAt));

        const snapshots = await tx
          .select()
          .from(competitorPageSnapshots)
          .where(eq(competitorPageSnapshots.projectId, parsed.data))
          .orderBy(desc(competitorPageSnapshots.capturedAt))
          .limit(60);

        return { project, monitors, runs, watches, snapshots };
      }
    );
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <GeoSovClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      project={state.project}
      initialMonitors={state.monitors.map((m) => ({
        id: m.id,
        promptText: m.promptText,
        enginesJson: Array.isArray(m.enginesJson)
          ? (m.enginesJson as string[])
          : ['google_aio', 'gemini'],
        createdAt: m.createdAt.toISOString(),
      }))}
      initialRuns={state.runs.map((r) => ({
        id: r.id,
        monitorId: r.monitorId,
        engine: r.engine,
        brandMentioned: r.brandMentioned,
        citationUrlsJson: Array.isArray(r.citationUrlsJson)
          ? (r.citationUrlsJson as string[])
          : [],
        competitorMentionsJson: Array.isArray(r.competitorMentionsJson)
          ? (r.competitorMentionsJson as string[])
          : [],
        sentiment: r.sentiment,
        excerpt: r.excerpt,
        checkedAt: r.checkedAt.toISOString(),
      }))}
      initialWatches={state.watches.map((w) => ({
        id: w.id,
        competitorDomain: w.competitorDomain,
        watchUrl: w.watchUrl,
        label: w.label,
        lastTitle: w.lastTitle,
        lastWordCount: w.lastWordCount,
        lastCheckedAt: w.lastCheckedAt ? w.lastCheckedAt.toISOString() : null,
      }))}
      initialSnapshots={state.snapshots.map((s) => ({
        id: s.id,
        watchId: s.watchId,
        pageTitle: s.pageTitle,
        wordCount: s.wordCount,
        changedFromPrev: s.changedFromPrev,
        diffSummary: s.diffSummary,
        capturedAt: s.capturedAt.toISOString(),
      }))}
    />
  );
}
