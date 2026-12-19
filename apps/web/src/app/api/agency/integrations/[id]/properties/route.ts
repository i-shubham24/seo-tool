import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { decryptSecret, getAdminDb, withTenantContext } from '@seo/db';
import { agencyIntegrations } from '@seo/db/schema';
import {
  CredentialExpiredError,
  listBingSites,
  listGoogleProperties,
} from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const integrationId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const row = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [found] = await tx
          .select()
          .from(agencyIntegrations)
          .where(eq(agencyIntegrations.id, integrationId))
          .limit(1);
        return found ?? null;
      }
    );

    if (!row) {
      throw new AuthError(404, 'Shared agency integration not found');
    }

    const secret = decryptSecret({
      encryptedRefreshToken: row.encryptedSecret,
      encryptionIv: row.encryptionIv,
      encryptionAuthTag: row.encryptionAuthTag,
    });

    const adminDb = getAdminDb();

    if (row.provider === 'google') {
      try {
        const listed = await listGoogleProperties({
          authType: row.authType === 'service_account' ? 'service_account' : 'oauth',
          secret,
        });
        await adminDb
          .update(agencyIntegrations)
          .set({ status: 'connected', lastVerifiedAt: new Date(), updatedAt: new Date() })
          .where(eq(agencyIntegrations.id, row.id));
        return NextResponse.json({ provider: 'google', ...listed });
      } catch (err) {
        if (err instanceof CredentialExpiredError) {
          await adminDb
            .update(agencyIntegrations)
            .set({ status: 'expired', updatedAt: new Date() })
            .where(eq(agencyIntegrations.id, row.id));
          return NextResponse.json(
            { error: err.message },
            { status: 400 }
          );
        }
        throw err;
      }
    }

    const listedBing = await listBingSites(secret);
    if (listedBing.bingAvailable) {
      await adminDb
        .update(agencyIntegrations)
        .set({ status: 'connected', lastVerifiedAt: new Date(), updatedAt: new Date() })
        .where(eq(agencyIntegrations.id, row.id));
    }
    return NextResponse.json({ provider: 'bing', ...listedBing });
  } catch (err) {
    return handleApiError(err);
  }
}
