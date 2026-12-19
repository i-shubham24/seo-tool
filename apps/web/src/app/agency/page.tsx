import { asc, eq } from 'drizzle-orm';
import { getAppDb, withTenantContext } from '@seo/db';
import {
  organization,
  projectCompetitors,
  projects,
  trackedKeywords,
  vOrgMonthlyApiSpend,
} from '@seo/db/schema';
import { requireAgencyRole } from '@/lib/rbac';
import { AgencyDashboardClient } from '@/components/agency/AgencyDashboardClient';

export const dynamic = 'force-dynamic';

export default async function AgencyPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const ctx = await requireAgencyRole();
  const sp = await searchParams;
  const initialTab =
    sp.tab === 'research' || sp.tab === 'orgs' ? sp.tab : 'projects';

  const organizations =
    ctx.role === 'agency_super_admin'
      ? await getAppDb()
          .select({
            id: organization.id,
            name: organization.name,
            slug: organization.slug,
            monthlyApiBudgetCents: organization.monthlyApiBudgetCents,
            primaryColor: organization.primaryColor,
          })
          .from(organization)
          .where(eq(organization.isArchived, false))
          .orderBy(asc(organization.name))
      : [
          {
            id: ctx.organization.id,
            name: ctx.organization.name,
            slug: ctx.organization.slug,
            monthlyApiBudgetCents: ctx.organization.monthlyApiBudgetCents,
            primaryColor: ctx.organization.primaryColor,
          },
        ];

  const tenantData = await withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const projRows = await tx
        .select({
          id: projects.id,
          organizationId: projects.organizationId,
          name: projects.name,
          domain: projects.domain,
          normalizedDomain: projects.normalizedDomain,
          targetCountry: projects.targetCountry,
          targetLanguage: projects.targetLanguage,
          isActive: projects.isActive,
        })
        .from(projects)
        .where(eq(projects.organizationId, ctx.orgId))
        .orderBy(asc(projects.name));

      const compRows = await tx
        .select({
          id: projectCompetitors.id,
          projectId: projectCompetitors.projectId,
          competitorDomain: projectCompetitors.competitorDomain,
          normalizedDomain: projectCompetitors.normalizedDomain,
        })
        .from(projectCompetitors)
        .where(eq(projectCompetitors.organizationId, ctx.orgId))
        .orderBy(asc(projectCompetitors.competitorDomain));

      const kwRows = await tx
        .select({
          id: trackedKeywords.id,
          projectId: trackedKeywords.projectId,
          keyword: trackedKeywords.keyword,
          country: trackedKeywords.country,
          device: trackedKeywords.device,
          trackFrequency: trackedKeywords.trackFrequency,
          maxDepth: trackedKeywords.maxDepth,
          isPriority: trackedKeywords.isPriority,
        })
        .from(trackedKeywords)
        .where(eq(trackedKeywords.organizationId, ctx.orgId))
        .orderBy(asc(trackedKeywords.keyword));

      const [spend] = await tx
        .select()
        .from(vOrgMonthlyApiSpend)
        .where(eq(vOrgMonthlyApiSpend.organizationId, ctx.orgId));

      return { projRows, compRows, kwRows, spend };
    }
  );

  const budget = tenantData.spend ?? {
    organizationId: ctx.orgId,
    organizationName: ctx.organization.name,
    budgetMicroUsd: ctx.organization.monthlyApiBudgetCents * 10000,
    spentMicroUsd: 0,
    remainingMicroUsd: ctx.organization.monthlyApiBudgetCents * 10000,
    cacheHitsCount: 0,
    paidCallsCount: 0,
    budgetUtilizationPct: '0.00',
  };

  return (
    <AgencyDashboardClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      activeOrg={ctx.organization}
      organizations={organizations}
      projects={tenantData.projRows}
      competitors={tenantData.compRows}
      keywords={tenantData.kwRows}
      budget={budget}
      initialTab={initialTab}
    />
  );
}
