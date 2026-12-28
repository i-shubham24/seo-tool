import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { eq, and } from 'drizzle-orm';
import { ZodError } from 'zod';
import { getAppDb, withTenantContext, type Database } from '@seo/db';
import { member, organization, type AppRole } from '@seo/db/schema';
import { resolveBrandColor } from '@/lib/brand-color';
import {
  BudgetExceededError,
  ForbiddenRoleError,
  InvalidAuditTargetError,
  ProviderHttpError,
} from '@seo/providers';
import { AiBudgetExceededError } from '@seo/ai';
import { auth } from './auth';
import { isAgencyRole } from './auth-permissions';
import { captureServerIncidentSafe } from './evolve-server';

export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 403 | 404,
    message: string
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/** A valid, authorized request that cannot be completed as sent (HTTP 400). */
export class BadRequestError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

export interface SessionContext {
  user: {
    id: string;
    email: string;
    name: string;
  };
  sessionId: string;
  orgId: string;
  role: AppRole;
  organization: {
    id: string;
    name: string;
    slug: string;
    whiteLabelLogoUrl: string | null;
    primaryColor: string;
    monthlyApiBudgetCents: number;
  };
}

/**
 * Resolves the authenticated Better Auth session and active organization membership
 * purely on the server. Throws AuthError(401) if unauthenticated or AuthError(403)
 * if the user has no valid organization membership.
 */
export async function requireSession(req?: Request): Promise<SessionContext> {
  const reqHeaders = req ? req.headers : await headers();
  const result = await auth.api.getSession({ headers: reqHeaders });

  if (!result?.user || !result?.session) {
    throw new AuthError(401, 'Authentication required');
  }

  const db = getAppDb();
  const memberships = await db
    .select({
      organizationId: member.organizationId,
      role: member.role,
    })
    .from(member)
    .where(eq(member.userId, result.user.id));

  if (memberships.length === 0) {
    throw new AuthError(403, 'User is not assigned to any organization');
  }

  const superAdminMembership = memberships.find(
    (m) => m.role === 'agency_super_admin'
  );
  const activeOrgId =
    (result.session as { activeOrganizationId?: string | null })
      .activeOrganizationId ?? null;

  let resolvedOrgId: string;
  let resolvedRole: AppRole;

  if (superAdminMembership) {
    resolvedRole = 'agency_super_admin';
    resolvedOrgId = activeOrgId ?? superAdminMembership.organizationId;
  } else {
    const matched = activeOrgId
      ? memberships.find((m) => m.organizationId === activeOrgId)
      : memberships[0];

    if (!matched) {
      throw new AuthError(403, 'No membership in active organization');
    }
    resolvedOrgId = matched.organizationId;
    resolvedRole = matched.role;
  }

  const [org] = await db
    .select({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      whiteLabelLogoUrl: organization.whiteLabelLogoUrl,
      primaryColor: organization.primaryColor,
      monthlyApiBudgetCents: organization.monthlyApiBudgetCents,
      isArchived: organization.isArchived,
    })
    .from(organization)
    .where(and(eq(organization.id, resolvedOrgId), eq(organization.isArchived, false)));

  if (!org) {
    throw new AuthError(403, 'Active organization is unavailable or archived');
  }

  return {
    user: {
      id: result.user.id,
      email: result.user.email,
      name: result.user.name,
    },
    sessionId: result.session.id,
    orgId: org.id,
    role: resolvedRole,
    organization: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      whiteLabelLogoUrl: org.whiteLabelLogoUrl,
      primaryColor: resolveBrandColor(org.primaryColor),
      monthlyApiBudgetCents: org.monthlyApiBudgetCents,
    },
  };
}

export async function requireAgencyRole(req?: Request): Promise<SessionContext> {
  const ctx = await requireSession(req);
  if (!isAgencyRole(ctx.role)) {
    throw new AuthError(403, 'Forbidden: Agency role required');
  }
  return ctx;
}

export async function requireSuperAdmin(req?: Request): Promise<SessionContext> {
  const ctx = await requireSession(req);
  if (ctx.role !== 'agency_super_admin') {
    throw new AuthError(403, 'Forbidden: Super admin role required');
  }
  return ctx;
}

export async function getTenantDb(req?: Request): Promise<{
  ctx: SessionContext;
  run: <T>(fn: (tx: Database) => Promise<T>) => Promise<T>;
}> {
  const ctx = await requireSession(req);
  return {
    ctx,
    run: <T>(fn: (tx: Database) => Promise<T>) =>
      withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        fn
      ),
  };
}

export function handleApiError(
  err: unknown,
  context?: {
    route?: string;
    organizationId?: string | null;
    suite?: 'seo' | 'security' | 'platform';
  }
): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof BadRequestError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  if (err instanceof ForbiddenRoleError) {
    return NextResponse.json({ error: err.message }, { status: err.status ?? 403 });
  }
  if (err instanceof BudgetExceededError) {
    return NextResponse.json(
      {
        error: err.message,
        remainingMicroUsd: err.remainingMicroUsd,
        requiredMicroUsd: err.requiredMicroUsd,
      },
      { status: 402 }
    );
  }
  if (err instanceof AiBudgetExceededError) {
    return NextResponse.json({ error: err.message }, { status: 402 });
  }
  if (err instanceof InvalidAuditTargetError) {
    return NextResponse.json({ error: `That address can't be checked: ${err.message}` }, { status: 400 });
  }
  if (err instanceof ProviderHttpError) {
    // Never echo the upstream URL: some carry API keys in the query string.
    console.error('[Provider Error]', err.status);
    return NextResponse.json({ error: `The data provider returned HTTP ${err.status}. Try again later.` }, { status: 502 });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      { error: 'Validation failed', details: err.flatten() },
      { status: 400 }
    );
  }
  console.error('[API Error]', err);
  void captureServerIncidentSafe({
    organizationId: context?.organizationId,
    suite: context?.suite ?? 'platform',
    source: 'api_5xx',
    routeOrWorker: context?.route ?? 'unknown-api-route',
    err,
  });
  return NextResponse.json(
    { error: 'Internal server error' },
    { status: 500 }
  );
}
