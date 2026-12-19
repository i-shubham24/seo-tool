import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import {
  clientReports,
  organizationAlertSettings,
  projects,
  seoTasks,
} from '@seo/db/schema';
import { validateHttpTargetUrl } from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const sendDigestSchema = z.object({
  reportId: z.string().uuid().optional(),
});

/**
 * Dispatches a structured weekly/monthly digest payload to the org's configured
 * digestWebhookUrl (Slack, Teams, Discord, or custom HTTPS endpoint).
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const rawBody = await req.text();
    const body = sendDigestSchema.parse(rawBody ? JSON.parse(rawBody) : {});

    const data = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            name: projects.name,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        const [settings] = await tx
          .select()
          .from(organizationAlertSettings)
          .where(eq(organizationAlertSettings.organizationId, project.organizationId));

        const [report] = body.reportId
          ? await tx
              .select()
              .from(clientReports)
              .where(eq(clientReports.id, body.reportId))
              .limit(1)
          : await tx
              .select()
              .from(clientReports)
              .where(eq(clientReports.projectId, projectId))
              .orderBy(desc(clientReports.periodEnd), desc(clientReports.createdAt))
              .limit(1);

        const tasks = await tx
          .select({
            title: seoTasks.title,
            status: seoTasks.status,
            weekBucket: seoTasks.weekBucket,
            clientVisible: seoTasks.clientVisible,
          })
          .from(seoTasks)
          .where(eq(seoTasks.projectId, projectId));

        return { project, settings: settings ?? null, report: report ?? null, tasks };
      }
    );

    const rawWebhookUrl = data.settings?.digestWebhookUrl?.trim();
    if (!rawWebhookUrl) {
      return NextResponse.json(
        {
          sent: false,
          reason: 'No digest webhook URL configured in Settings → Integrations.',
        },
        { status: 400 }
      );
    }

    const doneThisWeek = data.tasks
      .filter((t) => t.clientVisible && t.status === 'done')
      .slice(0, 8)
      .map((t) => `• ${t.title}`);
    const nextWeek = data.tasks
      .filter((t) => t.clientVisible && t.status !== 'done' && t.weekBucket === 'next_week')
      .slice(0, 8)
      .map((t) => `• ${t.title}`);

    const summaryText = [
      `*SEO Digest — ${data.project.name}* (${data.project.normalizedDomain})`,
      data.report
        ? `Report: ${data.report.title} (${data.report.periodStart} → ${data.report.periodEnd})`
        : 'Live Sprint Summary',
      doneThisWeek.length > 0 ? `\n*Done This Week:*\n${doneThisWeek.join('\n')}` : '',
      nextWeek.length > 0 ? `\n*Planned Next Week:*\n${nextWeek.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const webhookUrl = await validateHttpTargetUrl(rawWebhookUrl);
    if (!webhookUrl.startsWith('https://')) {
      return NextResponse.json(
        { sent: false, reason: 'Digest webhook URL must use https://.' },
        { status: 400 }
      );
    }

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: summaryText,
        content: summaryText,
        project: data.project.normalizedDomain,
        reportId: data.report?.id ?? null,
        sentAt: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    return NextResponse.json({
      sent: res.ok,
      statusCode: res.status,
      preview: summaryText,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
