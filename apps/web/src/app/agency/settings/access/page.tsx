import { redirect } from 'next/navigation';
import { withTenantContext } from '@seo/db';
import { AccessSettingsClient } from '@/components/settings/AccessSettingsClient';
import { requireSession } from '@/lib/rbac';
import { loadAccessOverview } from '@/lib/user-admin';

export const dynamic = 'force-dynamic';

/** Access & logins: shared admin password and client login management (super admin only). */
export default async function AccessSettingsPage() {
  const ctx = await requireSession();
  if (ctx.role !== 'agency_super_admin') redirect('/agency');

  const initial = await withTenantContext(
    { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
    (tx) => loadAccessOverview(tx)
  );

  return (
    <AccessSettingsClient
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      initial={initial}
    />
  );
}
