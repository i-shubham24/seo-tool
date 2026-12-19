import { desc, eq, inArray, sql } from 'drizzle-orm';
import { getAdminDb, withTenantContext } from '@seo/db';
import {
  agencyIntegrations,
  organizationAlertSettings,
  projects,
} from '@seo/db/schema';
import {
  AgencyIntegrationsClient,
  type AgencyIntegrationRow,
} from '@/components/settings/AgencyIntegrationsClient';
import type { PortalAlertsSettings } from '@/components/settings/PortalAlertsSettingsCard';
import { requireAgencyRole } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export default async function AgencySharedIntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string }>;
}) {
  const ctx = await requireAgencyRole();
  const sp = await searchParams;

  const { rows, alertSettings } = await withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    async (tx) => {
      const intRows = await tx
        .select({
          id: agencyIntegrations.id,
          provider: agencyIntegrations.provider,
          authType: agencyIntegrations.authType,
          accountLabel: agencyIntegrations.accountLabel,
          accountEmail: agencyIntegrations.accountEmail,
          status: agencyIntegrations.status,
          lastVerifiedAt: agencyIntegrations.lastVerifiedAt,
          createdAt: agencyIntegrations.createdAt,
        })
        .from(agencyIntegrations)
        .orderBy(desc(agencyIntegrations.createdAt));

      const [alertRow] = await tx
        .select()
        .from(organizationAlertSettings)
        .where(eq(organizationAlertSettings.organizationId, ctx.orgId));

      return { rows: intRows, alertSettings: alertRow ?? null };
    }
  );

  const ids = rows.map((r) => r.id);
  const counts = new Map<string, number>();

  if (ids.length > 0) {
    const adminDb = getAdminDb();
    const gCounts = await adminDb
      .select({
        integrationId: projects.googleAgencyIntegrationId,
        cnt: sql<number>`COUNT(*)::int`,
      })
      .from(projects)
      .where(inArray(projects.googleAgencyIntegrationId, ids))
      .groupBy(projects.googleAgencyIntegrationId);

    for (const r of gCounts) {
      if (r.integrationId) counts.set(r.integrationId, (counts.get(r.integrationId) ?? 0) + r.cnt);
    }

    const bCounts = await adminDb
      .select({
        integrationId: projects.bingAgencyIntegrationId,
        cnt: sql<number>`COUNT(*)::int`,
      })
      .from(projects)
      .where(inArray(projects.bingAgencyIntegrationId, ids))
      .groupBy(projects.bingAgencyIntegrationId);

    for (const r of bCounts) {
      if (r.integrationId) counts.set(r.integrationId, (counts.get(r.integrationId) ?? 0) + r.cnt);
    }
  }

  const formatted: AgencyIntegrationRow[] = rows.map((r) => ({
    id: r.id,
    provider: r.provider as AgencyIntegrationRow['provider'],
    authType: r.authType as AgencyIntegrationRow['authType'],
    accountLabel: r.accountLabel,
    accountEmail: r.accountEmail,
    status: r.status as AgencyIntegrationRow['status'],
    lastVerifiedAt: r.lastVerifiedAt ? r.lastVerifiedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    linkedProjectsCount: counts.get(r.id) ?? 0,
  }));

  const initialAlertSettings: PortalAlertsSettings = alertSettings
    ? {
        customPortalDomain: alertSettings.customPortalDomain,
        digestWebhookUrl: alertSettings.digestWebhookUrl,
        digestEmailTo: alertSettings.digestEmailTo,
        notifyOnReportPublish: alertSettings.notifyOnReportPublish,
        notifyOnCriticalRegression: alertSettings.notifyOnCriticalRegression,
      }
    : {
        customPortalDomain: null,
        digestWebhookUrl: null,
        digestEmailTo: null,
        notifyOnReportPublish: true,
        notifyOnCriticalRegression: true,
      };

  return (
    <AgencyIntegrationsClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      initialIntegrations={formatted}
      connectedBanner={sp.connected ?? null}
      initialAlertSettings={initialAlertSettings}
    />
  );
}
