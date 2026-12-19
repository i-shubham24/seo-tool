import { NextResponse } from 'next/server';
import { z } from 'zod';
import { encryptSecret, withTenantContext } from '@seo/db';
import { agencyIntegrations } from '@seo/db/schema';
import {
  exchangeServiceAccountAccessToken,
  ServiceAccountJsonSchema,
} from '@seo/providers';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';

const requestSchema = z.object({
  accountLabel: z.string().trim().min(2).max(120).optional(),
  serviceAccountJson: z.union([z.string().min(10), z.record(z.unknown())]),
});

const REQUIRED_SCOPES = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/analytics.readonly',
];

export async function POST(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = requestSchema.parse(await req.json());

    let parsedJson: unknown;
    if (typeof body.serviceAccountJson === 'string') {
      try {
        parsedJson = JSON.parse(body.serviceAccountJson);
      } catch {
        return NextResponse.json(
          { error: 'serviceAccountJson must be valid JSON' },
          { status: 400 }
        );
      }
    } else {
      parsedJson = body.serviceAccountJson;
    }

    const sa = ServiceAccountJsonSchema.parse(parsedJson);

    // Verify token exchange (automatically bypassed when MOCK_FREE_PROVIDERS=true)
    try {
      await exchangeServiceAccountAccessToken(sa, REQUIRED_SCOPES);
    } catch (err) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? `Service Account verification failed: ${err.message}`
              : 'Service Account verification failed',
        },
        { status: 400 }
      );
    }

    const encrypted = encryptSecret(JSON.stringify(sa));
    const label =
      body.accountLabel ??
      (sa.project_id
        ? `Service Account (${sa.project_id})`
        : 'Google Service Account');

    const [created] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        tx
          .insert(agencyIntegrations)
          .values({
            provider: 'google',
            authType: 'service_account',
            accountLabel: label,
            accountEmail: sa.client_email,
            encryptedSecret: encrypted.encryptedRefreshToken,
            encryptionIv: encrypted.encryptionIv,
            encryptionAuthTag: encrypted.encryptionAuthTag,
            scopes: REQUIRED_SCOPES,
            status: 'connected',
            lastVerifiedAt: new Date(),
            createdByUserId: ctx.user.id,
          })
          .returning({
            id: agencyIntegrations.id,
            provider: agencyIntegrations.provider,
            authType: agencyIntegrations.authType,
            accountLabel: agencyIntegrations.accountLabel,
            accountEmail: agencyIntegrations.accountEmail,
            scopes: agencyIntegrations.scopes,
            status: agencyIntegrations.status,
            lastVerifiedAt: agencyIntegrations.lastVerifiedAt,
            createdAt: agencyIntegrations.createdAt,
          })
    );

    return NextResponse.json({ integration: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
