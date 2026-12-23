import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { hashPassword } from 'better-auth/crypto';
import type { Database } from '@seo/db';
import {
  account,
  member,
  organization,
  projectMemberAccess,
  projects,
  session,
  user,
} from '@seo/db/schema';
import { BadRequestError } from './rbac';

/**
 * Super-admin management of client logins (client_admin / client_viewer).
 * Every function expects a transaction opened with the super admin's tenant
 * context (so project_member_access RLS allows the writes). Agency accounts are
 * never touched here: the shared admin password is changed by the signed-in
 * user through Better Auth's changePassword, which checks the current password.
 */

export type ClientLoginRole = 'client_admin' | 'client_viewer';
const CLIENT_ROLES: ClientLoginRole[] = ['client_admin', 'client_viewer'];

export interface AccessOverview {
  organizations: Array<{
    id: string;
    name: string;
    projects: Array<{ id: string; name: string; domain: string }>;
  }>;
  logins: Array<{
    userId: string;
    name: string;
    email: string;
    organizationId: string;
    organizationName: string;
    role: ClientLoginRole;
    projectIds: string[];
    createdAt: string;
    lastSignInAt: string | null;
  }>;
}

async function assertProjectsInOrg(tx: Database, organizationId: string, projectIds: string[]) {
  if (projectIds.length === 0) return;
  const rows = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), inArray(projects.id, projectIds)));
  if (rows.length !== new Set(projectIds).size) {
    throw new BadRequestError('One or more projects do not belong to this client');
  }
}

async function requireClientMembership(tx: Database, organizationId: string, userId: string) {
  const [m] = await tx
    .select({ id: member.id, role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)));
  if (!m || !CLIENT_ROLES.includes(m.role as ClientLoginRole)) {
    throw new BadRequestError('That client login was not found');
  }
  return m as { id: string; role: ClientLoginRole };
}

export async function loadAccessOverview(tx: Database): Promise<AccessOverview> {
  const orgs = await tx
    .select({ id: organization.id, name: organization.name })
    .from(organization)
    .where(eq(organization.isArchived, false))
    .orderBy(asc(organization.name));
  const projectRows = await tx
    .select({
      id: projects.id,
      name: projects.name,
      domain: projects.normalizedDomain,
      organizationId: projects.organizationId,
    })
    .from(projects)
    .orderBy(asc(projects.name));

  const memberRows = await tx
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      createdAt: user.createdAt,
      organizationId: member.organizationId,
      role: member.role,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(inArray(member.role, CLIENT_ROLES))
    .orderBy(asc(user.email));

  const userIds = [...new Set(memberRows.map((m) => m.userId))];
  const access = userIds.length
    ? await tx
        .select({
          userId: projectMemberAccess.userId,
          organizationId: projectMemberAccess.organizationId,
          projectId: projectMemberAccess.projectId,
        })
        .from(projectMemberAccess)
        .where(inArray(projectMemberAccess.userId, userIds))
    : [];
  const lastSeen = userIds.length
    ? await tx
        .select({ userId: session.userId, at: sql<Date>`max(${session.createdAt})` })
        .from(session)
        .where(inArray(session.userId, userIds))
        .groupBy(session.userId)
    : [];
  const lastSeenBy = new Map(lastSeen.map((r) => [r.userId, r.at]));
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));

  return {
    organizations: orgs.map((o) => ({
      id: o.id,
      name: o.name,
      projects: projectRows
        .filter((p) => p.organizationId === o.id)
        .map((p) => ({ id: p.id, name: p.name, domain: p.domain })),
    })),
    logins: memberRows
      .filter((m) => orgName.has(m.organizationId))
      .map((m) => {
        const seen = lastSeenBy.get(m.userId);
        return {
          userId: m.userId,
          name: m.name,
          email: m.email,
          organizationId: m.organizationId,
          organizationName: orgName.get(m.organizationId)!,
          role: m.role as ClientLoginRole,
          projectIds: access
            .filter((a) => a.userId === m.userId && a.organizationId === m.organizationId)
            .map((a) => a.projectId),
          createdAt: m.createdAt.toISOString(),
          lastSignInAt: seen ? new Date(seen).toISOString() : null,
        };
      }),
  };
}

export async function createClientLogin(
  tx: Database,
  input: {
    organizationId: string;
    name: string;
    email: string;
    password: string;
    role: ClientLoginRole;
    projectIds: string[];
  }
): Promise<{ userId: string }> {
  const [org] = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(and(eq(organization.id, input.organizationId), eq(organization.isArchived, false)));
  if (!org) throw new BadRequestError('That client was not found');

  const email = input.email.trim().toLowerCase();
  const [existing] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
  if (existing) {
    throw new BadRequestError('A login with this email already exists. Use a different email, or reset that login’s password.');
  }

  // Client admins see every project of their client; viewers only the ones picked.
  const projectIds = input.role === 'client_viewer' ? [...new Set(input.projectIds)] : [];
  if (input.role === 'client_viewer' && projectIds.length === 0) {
    throw new BadRequestError('Pick at least one project for a viewer');
  }
  await assertProjectsInOrg(tx, input.organizationId, projectIds);

  const userId = randomUUID();
  await tx.insert(user).values({ id: userId, name: input.name.trim(), email, emailVerified: true });
  await tx.insert(account).values({
    id: randomUUID(),
    userId,
    accountId: userId,
    providerId: 'credential',
    password: await hashPassword(input.password),
  });
  await tx.insert(member).values({
    id: randomUUID(),
    organizationId: input.organizationId,
    userId,
    role: input.role,
  });
  if (projectIds.length) {
    await tx
      .insert(projectMemberAccess)
      .values(projectIds.map((projectId) => ({ organizationId: input.organizationId, projectId, userId })));
  }
  return { userId };
}

/** Sets a new password for a client login and signs that login out everywhere. */
export async function resetClientPassword(
  tx: Database,
  input: { organizationId: string; userId: string; password: string }
): Promise<void> {
  await requireClientMembership(tx, input.organizationId, input.userId);
  const hash = await hashPassword(input.password);
  const updated = await tx
    .update(account)
    .set({ password: hash, updatedAt: new Date() })
    .where(and(eq(account.userId, input.userId), eq(account.providerId, 'credential')))
    .returning({ id: account.id });
  if (updated.length === 0) {
    await tx.insert(account).values({
      id: randomUUID(),
      userId: input.userId,
      accountId: input.userId,
      providerId: 'credential',
      password: hash,
    });
  }
  await tx.delete(session).where(eq(session.userId, input.userId));
}

export async function setViewerProjects(
  tx: Database,
  input: { organizationId: string; userId: string; projectIds: string[] }
): Promise<void> {
  const m = await requireClientMembership(tx, input.organizationId, input.userId);
  if (m.role !== 'client_viewer') {
    throw new BadRequestError('Client admins already see every project of their client');
  }
  const projectIds = [...new Set(input.projectIds)];
  await assertProjectsInOrg(tx, input.organizationId, projectIds);
  await tx
    .delete(projectMemberAccess)
    .where(
      and(
        eq(projectMemberAccess.organizationId, input.organizationId),
        eq(projectMemberAccess.userId, input.userId)
      )
    );
  await tx
    .insert(projectMemberAccess)
    .values(projectIds.map((projectId) => ({ organizationId: input.organizationId, projectId, userId: input.userId })));
}

/** Removes a client login's access to one client; deletes the user if nothing else remains. */
export async function removeClientLogin(
  tx: Database,
  input: { organizationId: string; userId: string }
): Promise<{ deletedUser: boolean }> {
  const m = await requireClientMembership(tx, input.organizationId, input.userId);
  await tx
    .delete(projectMemberAccess)
    .where(
      and(
        eq(projectMemberAccess.organizationId, input.organizationId),
        eq(projectMemberAccess.userId, input.userId)
      )
    );
  await tx.delete(member).where(eq(member.id, m.id));
  const remaining = await tx.select({ id: member.id }).from(member).where(eq(member.userId, input.userId));
  if (remaining.length === 0) {
    await tx.delete(user).where(eq(user.id, input.userId)); // cascades accounts and sessions
    return { deletedUser: true };
  }
  await tx.delete(session).where(eq(session.userId, input.userId));
  return { deletedUser: false };
}
