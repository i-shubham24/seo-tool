import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { eq, like, or } from 'drizzle-orm';
import { withTenantContext } from '@seo/db';
import { apiUsageLedger, member, organization, projects, session } from '@seo/db/schema';
import { AuthError, BadRequestError, handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { createProjectSchema, deleteProjectSchema, normalizeDomain } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = createProjectSchema.parse(await req.json());
    const normalized = normalizeDomain(body.domain);

    if (!normalized) {
      return NextResponse.json({ error: 'Invalid domain' }, { status: 400 });
    }

    // A new client and its first project are saved in one transaction: both or neither.
    const created = await withTenantContext(
      { orgId: body.organizationId ?? ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        let organizationId = body.organizationId;
        if (body.newClient) {
          const name = body.name.trim().slice(0, 120);
          const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'client';
          const taken = await tx
            .select({ slug: organization.slug })
            .from(organization)
            .where(or(eq(organization.slug, base), like(organization.slug, `${base}-%`)));
          const slug = taken.some((t) => t.slug === base) ? `${base}-${randomUUID().slice(0, 4)}` : base;
          const [org] = await tx
            .insert(organization)
            .values({ id: randomUUID(), name, slug, primaryColor: '#4361EE', monthlyApiBudgetCents: 500 })
            .returning({ id: organization.id });
          organizationId = org!.id;
        }
        const [project] = await tx
          .insert(projects)
          .values({
            organizationId: organizationId!,
            name: body.name,
            domain: body.domain.trim(),
            normalizedDomain: normalized,
            gscPropertyUri: body.gscPropertyUri ?? null,
            ga4PropertyId: body.ga4PropertyId ?? null,
            bingSiteUrl: body.bingSiteUrl ?? null,
            targetCountry: body.targetCountry,
            targetLanguage: body.targetLanguage,
          })
          .returning();
        return project;
      }
    );

    return NextResponse.json({ project: created }, { status: 201 });
  } catch (err) {
    if (isUniqueViolation(err, 'uq_projects_org_domain')) {
      return NextResponse.json(
        { error: 'This client already has a project for that domain. Open it from the project list instead.' },
        { status: 409 }
      );
    }
    return handleApiError(err);
  }
}

/**
 * Removes a project and everything recorded for it (audits, reports, keywords, history).
 * Super admin only, and the caller must type the project name. Spend-ledger rows are kept
 * (their project link is cleared) so monthly spend stays accurate.
 */
export async function DELETE(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = deleteProjectSchema.parse(await req.json());
    const removed = await withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
      const [project] = await tx
        .select({ id: projects.id, name: projects.name, organizationId: projects.organizationId })
        .from(projects)
        .where(eq(projects.id, body.projectId));
      if (!project) throw new AuthError(404, 'Project not found');
      if (project.name.trim().toLowerCase() !== body.confirmName.trim().toLowerCase()) {
        throw new BadRequestError('The name you typed does not match the project name');
      }
      await tx.delete(projects).where(eq(projects.id, project.id));

      // A client left with no websites, no client logins and no spend history is removed too,
      // so empty clients do not pile up in the client switcher.
      const orgId = project.organizationId;
      const [left] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.organizationId, orgId)).limit(1);
      const [login] = await tx.select({ id: member.id }).from(member).where(eq(member.organizationId, orgId)).limit(1);
      const [spend] = await tx
        .select({ id: apiUsageLedger.id })
        .from(apiUsageLedger)
        .where(eq(apiUsageLedger.organizationId, orgId))
        .limit(1);
      let clientRemoved = false;
      if (!left && !login && !spend) {
        await tx.update(session).set({ activeOrganizationId: null }).where(eq(session.activeOrganizationId, orgId));
        await tx.delete(organization).where(eq(organization.id, orgId));
        clientRemoved = true;
      }
      return { ...project, clientRemoved };
    });
    return NextResponse.json({ removed: { id: removed.id, name: removed.name }, clientRemoved: removed.clientRemoved });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Postgres unique_violation (23505) on a given constraint, also when wrapped by Drizzle. */
function isUniqueViolation(err: unknown, constraint: string): boolean {
  for (let e: unknown = err, i = 0; e && i < 3; e = (e as { cause?: unknown }).cause, i++) {
    const pg = e as { code?: string; constraint?: string };
    if (pg.code === '23505' && pg.constraint === constraint) return true;
  }
  return false;
}
