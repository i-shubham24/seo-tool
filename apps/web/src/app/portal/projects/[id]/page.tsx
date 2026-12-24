import { notFound } from 'next/navigation';
import { getLatestPublication, readableProjectName } from '@/lib/client-publication';
import type { ProjectOverviewData } from '@/lib/project-overview';
import { requireSession } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { ProjectOverviewClient } from '@/components/projects/ProjectOverviewClient';
import { NotPublishedNotice } from '@/components/portal/NotPublishedNotice';

export const dynamic = 'force-dynamic';

/** Client portal overview: the frozen copy from the latest publication (spec 14). */
export default async function PortalProjectOverviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireSession();
  const projectName = await readableProjectName(ctx, parsed.data);
  if (!projectName) notFound();

  const user = { name: ctx.user.name, email: ctx.user.email, role: ctx.role };
  const pub = await getLatestPublication(ctx, parsed.data);
  const overview = pub?.snapshot.overview as ProjectOverviewData | undefined;
  if (!overview) {
    return <NotPublishedNotice user={user} organization={ctx.organization} projectId={parsed.data} projectName={projectName} />;
  }

  return <ProjectOverviewClient mode="portal" user={user} organization={ctx.organization} data={overview} />;
}
