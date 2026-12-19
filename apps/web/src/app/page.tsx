import { redirect } from 'next/navigation';
import { AuthError, requireSession } from '@/lib/rbac';
import { isAgencyRole } from '@/lib/auth-permissions';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  let ctx;
  try {
    ctx = await requireSession();
  } catch (err) {
    if (err instanceof AuthError) {
      redirect('/login');
    }
    throw err;
  }

  if (isAgencyRole(ctx.role)) {
    redirect('/agency');
  }
  redirect('/portal');
}
