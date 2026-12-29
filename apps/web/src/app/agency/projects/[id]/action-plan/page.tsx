import { notFound } from 'next/navigation';
import { and, asc, desc, eq } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import {
  competitorBattlecards,
  projectCompetitors,
  projects,
  seoTasks,
} from '@seo/db/schema';
import { AuthError, requireAgencyRole } from '@/lib/rbac';
import { loadSeoWinRatesByCategory } from '@/lib/evolve-server';
import { uuidParamSchema } from '@/lib/schemas';
import {
  ActionPlanClient,
  type BattlecardRow,
  type SeoTaskRow,
} from '@/components/action-plan/ActionPlanClient';

export const dynamic = 'force-dynamic';

export default async function AgencyActionPlanPage({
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

        const competitors = await tx
          .select({
            id: projectCompetitors.id,
            normalizedDomain: projectCompetitors.normalizedDomain,
            competitorDomain: projectCompetitors.competitorDomain,
          })
          .from(projectCompetitors)
          .where(
            and(
              eq(projectCompetitors.projectId, parsed.data),
              eq(projectCompetitors.isActive, true)
            )
          )
          .orderBy(asc(projectCompetitors.normalizedDomain));

        const tasks = await tx
          .select()
          .from(seoTasks)
          .where(eq(seoTasks.projectId, parsed.data))
          .orderBy(desc(seoTasks.createdAt));

        const battlecards = await tx
          .select()
          .from(competitorBattlecards)
          .where(eq(competitorBattlecards.projectId, parsed.data))
          .orderBy(desc(competitorBattlecards.createdAt))
          .limit(10);

        const categoryWinRates = await loadSeoWinRatesByCategory(tx, ctx.orgId);

        return { project, competitors, tasks, battlecards, categoryWinRates };
      }
    );
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) notFound();
    throw err;
  }

  const formattedTasks: SeoTaskRow[] = state.tasks.map((t) => ({
    ...t,
    completedAt: t.completedAt ? t.completedAt.toISOString() : null,
    createdAt: t.createdAt.toISOString(),
    publishPayloadJson: (t.publishPayloadJson as SeoTaskRow['publishPayloadJson']) ?? null,
  }));

  const formattedBattlecards: BattlecardRow[] = state.battlecards.map((b) => ({
    id: b.id,
    competitorDomain: b.competitorDomain,
    comparisonJson: b.comparisonJson as BattlecardRow['comparisonJson'],
    aiAnalysisJson: b.aiAnalysisJson as BattlecardRow['aiAnalysisJson'],
    modelUsed: b.modelUsed,
    createdAt: b.createdAt.toISOString(),
  }));

  return (
    <ActionPlanClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={{
        id: ctx.organization.id,
        name: ctx.organization.name,
        whiteLabelLogoUrl: ctx.organization.whiteLabelLogoUrl,
        primaryColor: ctx.organization.primaryColor,
      }}
      project={state.project}
      competitors={state.competitors}
      initialTasks={formattedTasks}
      initialBattlecards={formattedBattlecards}
      categoryWinRates={state.categoryWinRates}
    />
  );
}
