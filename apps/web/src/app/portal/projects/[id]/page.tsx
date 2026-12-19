import { notFound } from 'next/navigation';
import { loadProjectOverview } from '@/lib/project-overview';
import { AuthError, requireSession } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { ProjectOverviewClient } from '@/components/projects/ProjectOverviewClient';

export const dynamic = 'force-dynamic';

export default async function PortalProjectOverviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireSession();

  let overview;
  try {
    overview = await loadProjectOverview(ctx, parsed.data);
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <ProjectOverviewClient
      mode="portal"
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      data={overview}
    />
  );
}
