import { redirect } from 'next/navigation';
import { AuthError, requireAgencyRole } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export default async function AgencyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  try {
    await requireAgencyRole();
  } catch (err) {
    if (err instanceof AuthError) {
      if (err.status === 401) {
        redirect('/login');
      }
      redirect('/portal');
    }
    throw err;
  }

  return <>{children}</>;
}
