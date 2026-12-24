import { notFound } from 'next/navigation';
import { getLatestPublication, readableProjectName } from '@/lib/client-publication';
import type { loadCwvAndBotLogs } from '@/lib/cwv-logs';
import { requireSession } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadSiteHealthIssues, type SiteHealthIssuesResponse } from '@/lib/site-health';
import { SiteHealthClient } from '@/components/projects/SiteHealthClient';
import { NotPublishedNotice } from '@/components/portal/NotPublishedNotice';

export const dynamic = 'force-dynamic';

type CwvAndLogs = Awaited<ReturnType<typeof loadCwvAndBotLogs>>;

/** Client portal Site Health: the frozen copy from the latest publication (spec 14). */
export default async function PortalSiteHealthPage({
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
  const summary = pub?.snapshot.healthSummary;
  if (!pub || !summary) {
    return <NotPublishedNotice user={user} organization={ctx.organization} projectId={parsed.data} projectName={projectName} />;
  }

  const issues: SiteHealthIssuesResponse = pub.auditRunId
    ? await loadSiteHealthIssues(
        ctx,
        parsed.data,
        { auditRunId: pub.auditRunId, page: 1, pageSize: 25 },
        { asClient: true }
      )
    : { auditRunId: null, total: 0, page: 1, pageSize: 25, categories: [], issues: [] };
  const cwvAndLogs = (pub.snapshot.cwvAndLogs ?? { cwvSnapshots: [], logAnalyses: [] }) as CwvAndLogs;

  return (
    <SiteHealthClient
      mode="portal"
      user={user}
      organization={ctx.organization}
      initialSummary={summary}
      initialIssues={issues}
      initialCwvSnapshots={cwvAndLogs.cwvSnapshots}
      initialLogAnalyses={cwvAndLogs.logAnalyses}
      hasPublishedPageCheck={Boolean(pub.pageCheckBatchId)}
    />
  );
}
