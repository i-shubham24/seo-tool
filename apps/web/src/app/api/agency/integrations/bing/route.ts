import { NextResponse } from 'next/server';
import { z } from 'zod';
import { encryptSecret, withTenantContext } from '@seo/db';
import { agencyIntegrations } from '@seo/db/schema';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';

const bingSchema = z.object({
  accountLabel: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .default('Agency Bing Webmaster Key'),
  apiKey: z.string().trim().min(8).max(512),
});

export async function POST(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = bingSchema.parse(await req.json());
    const encrypted = encryptSecret(body.apiKey);

    const [created] = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) =>
        tx
          .insert(agencyIntegrations)
          .values({
            provider: 'bing',
            authType: 'api_key',
            accountLabel: body.accountLabel,
            accountEmail: null,
            encryptedSecret: encrypted.encryptedRefreshToken,
            encryptionIv: encrypted.encryptionIv,
            encryptionAuthTag: encrypted.encryptionAuthTag,
            scopes: ['webmaster:readonly'],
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
