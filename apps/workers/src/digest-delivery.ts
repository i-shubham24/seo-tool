/**
 * M9 Monday Digest & Drift Alert delivery (webhook + email).
 *
 * - Webhook: org `digestWebhookUrl` (Slack / Teams / Discord / custom HTTPS),
 *   SSRF-validated, https only.
 * - Email: Resend HTTP API when `RESEND_API_KEY` + `DIGEST_EMAIL_FROM` are set,
 *   sent to the org's `digestEmailTo` (comma-separated), with the weekly PDF attached.
 *   Without those env vars email is skipped (reported as `skipped`), never an error.
 */
import { readFile, stat } from 'node:fs/promises';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '@seo/db';
import {
  clientReports,
  organizationAlertSettings,
  projects,
  seoTasks,
} from '@seo/db/schema';
import { validateHttpTargetUrl } from '@seo/providers';

export type ChannelResult = 'sent' | 'failed' | 'skipped';

export interface DeliveryResult {
  webhook: ChannelResult;
  email: ChannelResult;
  detail: string[];
}

type FetchLike = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;

const MAX_PDF_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export function parseEmailRecipients(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const email = z.string().trim().email();
  return [
    ...new Set(
      raw
        .split(/[,;\s]+/)
        .map((e) => e.trim())
        .filter((e) => email.safeParse(e).success)
    ),
  ].slice(0, 20);
}

export function buildDigestText(params: {
  projectName: string;
  domain: string;
  reportTitle: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  doneTasks: string[];
  nextWeekTasks: string[];
  reportLink?: string | null;
}): string {
  return [
    `*SEO Digest — ${params.projectName}* (${params.domain})`,
    params.reportTitle
      ? `Report: ${params.reportTitle}${
          params.periodStart && params.periodEnd ? ` (${params.periodStart} → ${params.periodEnd})` : ''
        }`
      : 'Live Sprint Summary',
    params.doneTasks.length > 0
      ? `\n*Done This Week:*\n${params.doneTasks.map((t) => `• ${t}`).join('\n')}`
      : '',
    params.nextWeekTasks.length > 0
      ? `\n*Planned Next Week:*\n${params.nextWeekTasks.map((t) => `• ${t}`).join('\n')}`
      : '',
    params.reportLink ? `\nFull report: ${params.reportLink}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
  );
}

/** Plain digest text (Slack-style *bold* and • bullets) → simple HTML email body. */
export function digestTextToHtml(text: string): string {
  const body = escapeHtml(text)
    .replace(/\*(.+?)\*/g, '<strong>$1</strong>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
    .replace(/\n/g, '<br>');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111827">${body}</div>`;
}

export async function postWebhook(
  rawUrl: string,
  text: string,
  extra: Record<string, unknown>,
  fetchImpl: FetchLike = (u, i) => fetch(u, i)
): Promise<{ result: ChannelResult; detail: string }> {
  let url: string;
  try {
    url = await validateHttpTargetUrl(rawUrl.trim());
  } catch (err) {
    return { result: 'failed', detail: `webhook blocked: ${(err as Error).message.slice(0, 120)}` };
  }
  if (!url.startsWith('https://')) {
    return { result: 'failed', detail: 'webhook must use https://' };
  }
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `text` for Slack/Teams, `content` for Discord.
      body: JSON.stringify({ text, content: text.slice(0, 1900), ...extra }),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok
      ? { result: 'sent', detail: `webhook ${res.status}` }
      : { result: 'failed', detail: `webhook HTTP ${res.status}` };
  } catch (err) {
    return { result: 'failed', detail: `webhook error: ${(err as Error).message.slice(0, 120)}` };
  }
}

export async function sendEmailViaResend(
  params: {
    to: string[];
    subject: string;
    text: string;
    pdfPath?: string | null;
    pdfFilename?: string;
  },
  fetchImpl: FetchLike = (u, i) => fetch(u, i)
): Promise<{ result: ChannelResult; detail: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.DIGEST_EMAIL_FROM;
  if (params.to.length === 0) return { result: 'skipped', detail: 'no digestEmailTo configured' };
  if (!apiKey || !from) {
    return { result: 'skipped', detail: 'email not configured (RESEND_API_KEY / DIGEST_EMAIL_FROM)' };
  }

  const attachments: Array<{ filename: string; content: string }> = [];
  if (params.pdfPath) {
    try {
      const info = await stat(params.pdfPath);
      if (info.size <= MAX_PDF_ATTACHMENT_BYTES) {
        attachments.push({
          filename: params.pdfFilename ?? 'seo-weekly-report.pdf',
          content: (await readFile(params.pdfPath)).toString('base64'),
        });
      }
    } catch {
      // PDF missing (e.g. skipPdfRender) — send without attachment.
    }
  }

  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: params.to,
        subject: params.subject,
        text: params.text.replace(/\*/g, ''),
        html: digestTextToHtml(params.text),
        ...(attachments.length > 0 ? { attachments } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    return res.ok
      ? { result: 'sent', detail: `email ${res.status} (${params.to.length} recipient(s))` }
      : { result: 'failed', detail: `email HTTP ${res.status}` };
  } catch (err) {
    return { result: 'failed', detail: `email error: ${(err as Error).message.slice(0, 120)}` };
  }
}

/** Delivers a finished weekly report to the org's webhook and email recipients. */
export async function deliverWeeklyDigest(
  db: Database,
  params: { projectId: string; reportId: string },
  fetchImpl?: FetchLike
): Promise<DeliveryResult> {
  const [project] = await db
    .select({
      id: projects.id,
      organizationId: projects.organizationId,
      name: projects.name,
      normalizedDomain: projects.normalizedDomain,
    })
    .from(projects)
    .where(eq(projects.id, params.projectId));
  if (!project) return { webhook: 'skipped', email: 'skipped', detail: ['project not found'] };

  const [settings] = await db
    .select()
    .from(organizationAlertSettings)
    .where(eq(organizationAlertSettings.organizationId, project.organizationId));

  const [report] = await db
    .select()
    .from(clientReports)
    .where(eq(clientReports.id, params.reportId))
    .limit(1);

  const tasks = await db
    .select({
      title: seoTasks.title,
      status: seoTasks.status,
      weekBucket: seoTasks.weekBucket,
      clientVisible: seoTasks.clientVisible,
    })
    .from(seoTasks)
    .where(eq(seoTasks.projectId, project.id))
    .orderBy(desc(seoTasks.updatedAt));

  const appUrl = process.env.APP_URL?.replace(/\/+$/, '');
  const text = buildDigestText({
    projectName: project.name,
    domain: project.normalizedDomain,
    reportTitle: report?.title ?? null,
    periodStart: report ? String(report.periodStart) : null,
    periodEnd: report ? String(report.periodEnd) : null,
    doneTasks: tasks
      .filter((t) => t.clientVisible && t.status === 'done')
      .slice(0, 8)
      .map((t) => t.title),
    nextWeekTasks: tasks
      .filter((t) => t.clientVisible && t.status !== 'done' && t.weekBucket === 'next_week')
      .slice(0, 8)
      .map((t) => t.title),
    reportLink: appUrl ? `${appUrl}/agency/projects/${project.id}/reports` : null,
  });

  const detail: string[] = [];
  let webhook: ChannelResult = 'skipped';
  if (settings?.digestWebhookUrl?.trim()) {
    const r = await postWebhook(
      settings.digestWebhookUrl,
      text,
      { project: project.normalizedDomain, reportId: report?.id ?? null, sentAt: new Date().toISOString() },
      fetchImpl
    );
    webhook = r.result;
    detail.push(r.detail);
  } else {
    detail.push('no digestWebhookUrl configured');
  }

  const emailRes = await sendEmailViaResend(
    {
      to: parseEmailRecipients(settings?.digestEmailTo),
      subject: `Weekly SEO digest — ${project.name}`,
      text,
      pdfPath: report?.pdfStoragePath ?? null,
      pdfFilename: `${project.normalizedDomain}-weekly-seo-report.pdf`,
    },
    fetchImpl
  );
  detail.push(emailRes.detail);

  return { webhook, email: emailRes.result, detail };
}

/** Alerts the org when the weekly drift guard finds critical SEO contract regressions. */
export async function sendCriticalDriftAlert(
  db: Database,
  params: {
    projectId: string;
    organizationId: string;
    projectName: string;
    domain: string;
    findings: Array<{ url: string; messages: string[] }>;
  },
  fetchImpl?: FetchLike
): Promise<DeliveryResult> {
  const [settings] = await db
    .select()
    .from(organizationAlertSettings)
    .where(eq(organizationAlertSettings.organizationId, params.organizationId));
  if (settings && settings.notifyOnCriticalRegression === false) {
    return { webhook: 'skipped', email: 'skipped', detail: ['critical alerts disabled'] };
  }
  const text = [
    `*Critical SEO drift — ${params.projectName}* (${params.domain})`,
    ...params.findings.slice(0, 10).map(
      (f) => `\n*${f.url}*\n${f.messages.slice(0, 5).map((m) => `• ${m}`).join('\n')}`
    ),
  ].join('\n');

  const detail: string[] = [];
  let webhook: ChannelResult = 'skipped';
  if (settings?.digestWebhookUrl?.trim()) {
    const r = await postWebhook(
      settings.digestWebhookUrl,
      text,
      { project: params.domain, alert: 'critical_drift', sentAt: new Date().toISOString() },
      fetchImpl
    );
    webhook = r.result;
    detail.push(r.detail);
  }
  const emailRes = await sendEmailViaResend(
    {
      to: parseEmailRecipients(settings?.digestEmailTo),
      subject: `Critical SEO drift detected — ${params.projectName}`,
      text,
    },
    fetchImpl
  );
  detail.push(emailRes.detail);
  return { webhook, email: emailRes.result, detail };
}

/** Last full Monday–Sunday week before `now` (UTC), as YYYY-MM-DD strings. */
export function previousWeekRange(now: Date = new Date()): { periodStart: string; periodEnd: string } {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = d.getUTCDay(); // 0 = Sun
  const daysSinceMonday = (dow + 6) % 7;
  const thisMonday = new Date(d.getTime() - daysSinceMonday * 86_400_000);
  const start = new Date(thisMonday.getTime() - 7 * 86_400_000);
  const end = new Date(thisMonday.getTime() - 86_400_000);
  return {
    periodStart: start.toISOString().slice(0, 10),
    periodEnd: end.toISOString().slice(0, 10),
  };
}
