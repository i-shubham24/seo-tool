import { redirect } from 'next/navigation';
import { AuthError, requireSession } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  try {
    await requireSession();
  } catch (err) {
    if (err instanceof AuthError) {
      redirect('/login');
    }
    throw err;
  }

  return <>{children}</>;
}
