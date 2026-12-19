import { NextResponse } from 'next/server';
import { desc, inArray, sql } from 'drizzle-orm';
import { getAdminDb, withTenantContext } from '@seo/db';
import { agencyIntegrations, projects } from '@seo/db/schema';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';

export async function GET(req: Request) {
  try {
    const ctx = await requireAgencyRole(req);

    // Strictly read sanitized metadata via seo_app_user + RLS (never return secret/iv/tag)
    const rows = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        tx
          .select({
            id: agencyIntegrations.id,
            provider: agencyIntegrations.provider,
            authType: agencyIntegrations.authType,
            accountLabel: agencyIntegrations.accountLabel,
            accountEmail: agencyIntegrations.accountEmail,
            scopes: agencyIntegrations.scopes,
            status: agencyIntegrations.status,
            lastVerifiedAt: agencyIntegrations.lastVerifiedAt,
            createdAt: agencyIntegrations.createdAt,
            updatedAt: agencyIntegrations.updatedAt,
          })
          .from(agencyIntegrations)
          .orderBy(desc(agencyIntegrations.createdAt))
    );

    const ids = rows.map((r) => r.id);
    const countsById = new Map<string, number>();

    if (ids.length > 0) {
      const adminDb = getAdminDb();
      const googleCounts = await adminDb
        .select({
          integrationId: projects.googleAgencyIntegrationId,
          cnt: sql<number>`COUNT(*)::int`,
        })
        .from(projects)
        .where(inArray(projects.googleAgencyIntegrationId, ids))
        .groupBy(projects.googleAgencyIntegrationId);

      for (const row of googleCounts) {
        if (row.integrationId) {
          countsById.set(
            row.integrationId,
            (countsById.get(row.integrationId) ?? 0) + row.cnt
          );
        }
      }

      const bingCounts = await adminDb
        .select({
          integrationId: projects.bingAgencyIntegrationId,
          cnt: sql<number>`COUNT(*)::int`,
        })
        .from(projects)
        .where(inArray(projects.bingAgencyIntegrationId, ids))
        .groupBy(projects.bingAgencyIntegrationId);

      for (const row of bingCounts) {
        if (row.integrationId) {
          countsById.set(
            row.integrationId,
            (countsById.get(row.integrationId) ?? 0) + row.cnt
          );
        }
      }
    }

    return NextResponse.json({
      integrations: rows.map((r) => ({
        ...r,
        linkedProjectsCount: countsById.get(r.id) ?? 0,
      })),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
