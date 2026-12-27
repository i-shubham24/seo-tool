import { redirect } from 'next/navigation';
import { AuthError, requireSession } from '@/lib/rbac';
import { isAgencyRole } from '@/lib/auth-permissions';

export const dynamic = 'force-dynamic';

/**
 * Security Audit Suite layout guard.
 * Enforces strictly server-side super-admin access:
 * - Unauthenticated -> /login
 * - agency_analyst -> /agency
 * - client_admin / client_viewer -> /portal
 */
export default async function SecurityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let ctxRole: string | null = null;
  let unauthenticated = false;

  try {
    const ctx = await requireSession();
    ctxRole = ctx.role;
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) {
      unauthenticated = true;
    } else if (err instanceof AuthError) {
      redirect('/portal');
    } else {
      throw err;
    }
  }

  if (unauthenticated) {
    redirect('/login');
  }

  if (ctxRole !== 'agency_super_admin') {
    if (ctxRole && isAgencyRole(ctxRole as Parameters<typeof isAgencyRole>[0])) {
      redirect('/agency');
    }
    redirect('/portal');
  }

  return <>{children}</>;
}
