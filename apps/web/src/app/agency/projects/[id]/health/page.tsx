import { notFound } from 'next/navigation';
import { AuthError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';
import { loadCwvAndBotLogs } from '@/lib/cwv-logs';
import { loadSiteHealthIssues, loadSiteHealthSummary } from '@/lib/site-health';
import { SiteHealthClient } from '@/components/projects/SiteHealthClient';

export const dynamic = 'force-dynamic';

export default async function AgencySiteHealthPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const parsed = uuidParamSchema.safeParse(id);
  if (!parsed.success) notFound();

  const ctx = await requireAgencyRole();

  let summary;
  let issues;
  let cwvAndLogs;
  try {
    summary = await loadSiteHealthSummary(ctx, parsed.data);
    issues = await loadSiteHealthIssues(ctx, parsed.data, {
      auditRunId: summary.latestCompletedRun?.id,
      page: 1,
      pageSize: 25,
    });
    cwvAndLogs = await loadCwvAndBotLogs(ctx, parsed.data);
  } catch (err) {
    if (err instanceof AuthError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <SiteHealthClient
      mode="agency"
      user={{ name: ctx.user.name, email: ctx.user.email, role: ctx.role }}
      organization={ctx.organization}
      initialSummary={summary}
      initialIssues={issues}
      initialCwvSnapshots={cwvAndLogs.cwvSnapshots}
      initialLogAnalyses={cwvAndLogs.logAnalyses}
    />
  );
}
