import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { organizationAlertSettings } from '@seo/db/schema';
import { validateHttpTargetUrl } from '@seo/providers';
import {
  handleApiError,
  requireAgencyRole,
  requireSuperAdmin,
} from '@/lib/rbac';

const alertSettingsSchema = z.object({
  customPortalDomain: z
    .string()
    .trim()
    .max(255)
    .optional()
    .nullable(),
  digestWebhookUrl: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable(),
  digestEmailTo: z
    .string()
    .trim()
    .email()
    .or(z.literal(''))
    .optional()
    .nullable(),
  notifyOnReportPublish: z.boolean().default(true),
  notifyOnCriticalRegression: z.boolean().default(true),
});

export async function GET(req: Request) {
  try {
    const ctx = await requireAgencyRole(req);

    const [row] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(organizationAlertSettings)
          .where(eq(organizationAlertSettings.organizationId, ctx.orgId))
    );

    return NextResponse.json({
      settings: row ?? {
        organizationId: ctx.orgId,
        customPortalDomain: null,
        digestWebhookUrl: null,
        digestEmailTo: null,
        notifyOnReportPublish: true,
        notifyOnCriticalRegression: true,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = alertSettingsSchema.parse(await req.json());

    let safeWebhook: string | null = null;
    if (body.digestWebhookUrl && body.digestWebhookUrl.trim()) {
      safeWebhook = await validateHttpTargetUrl(body.digestWebhookUrl.trim(), {
        skipDnsLookup: process.env.MOCK_FREE_PROVIDERS === 'true',
      });
    }

    const cleanDomain = body.customPortalDomain?.trim() || null;
    const cleanEmail = body.digestEmailTo?.trim() || null;

    const [saved] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .insert(organizationAlertSettings)
          .values({
            organizationId: ctx.orgId,
            customPortalDomain: cleanDomain,
            digestWebhookUrl: safeWebhook,
            digestEmailTo: cleanEmail,
            notifyOnReportPublish: body.notifyOnReportPublish,
            notifyOnCriticalRegression: body.notifyOnCriticalRegression,
            updatedByUserId: ctx.user.id,
          })
          .onConflictDoUpdate({
            target: organizationAlertSettings.organizationId,
            set: {
              customPortalDomain: cleanDomain,
              digestWebhookUrl: safeWebhook,
              digestEmailTo: cleanEmail,
              notifyOnReportPublish: body.notifyOnReportPublish,
              notifyOnCriticalRegression: body.notifyOnCriticalRegression,
              updatedByUserId: ctx.user.id,
              updatedAt: new Date(),
            },
          })
          .returning()
    );

    return NextResponse.json({ settings: saved });
  } catch (err) {
    return handleApiError(err);
  }
}
