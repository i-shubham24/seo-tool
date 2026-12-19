import { NextResponse } from 'next/server';
import { z } from 'zod';
import { encryptSecret, withTenantContext } from '@seo/db';
import { agencyIntegrations } from '@seo/db/schema';
import { getRedisClient } from '@/lib/queues';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';

const statePayloadSchema = z.object({
  userId: z.string().min(1),
  mode: z.literal('agency_shared'),
  accountLabel: z.string().min(1).default('Agency Main Google'),
});

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  scope: z.string().optional(),
});

const userInfoSchema = z.object({
  email: z.string().email().optional(),
});

export async function GET(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const url = new URL(req.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');

    if (!code || !state) {
      return NextResponse.json(
        { error: 'Missing Google OAuth callback code or state' },
        { status: 400 }
      );
    }

    const redis = getRedisClient();
    const stateKey = `oauth:agency:google:${state}`;
    const rawState = await redis.get(stateKey);
    if (!rawState) {
      return NextResponse.json(
        { error: 'Expired or invalid OAuth CSRF state' },
        { status: 400 }
      );
    }
    await redis.del(stateKey);

    const parsedState = statePayloadSchema.parse(JSON.parse(rawState));
    if (parsedState.userId !== ctx.user.id) {
      return NextResponse.json(
        { error: 'OAuth state user mismatch' },
        { status: 403 }
      );
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
    if (!clientId || !clientSecret) {
      return NextResponse.json(
        { error: 'Google OAuth credentials are not configured' },
        { status: 400 }
      );
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${appUrl}/api/agency/integrations/google/agency-callback`,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.json(
        { error: 'Failed to exchange Google OAuth code' },
        { status: 502 }
      );
    }

    const tokens = tokenResponseSchema.parse(await tokenRes.json());

    let accountEmail: string | null = null;
    try {
      const infoRes = await fetch(
        'https://www.googleapis.com/oauth2/v2/userinfo',
        { headers: { Authorization: `Bearer ${tokens.access_token}` } }
      );
      if (infoRes.ok) {
        const info = userInfoSchema.safeParse(await infoRes.json());
        if (info.success && info.data.email) {
          accountEmail = info.data.email;
        }
      }
    } catch {
      // Optional userinfo lookup failure should not block OAuth completion
    }

    const encrypted = encryptSecret(tokens.refresh_token);
    const scopes = tokens.scope ? tokens.scope.split(/\s+/).filter(Boolean) : [];

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        await tx.insert(agencyIntegrations).values({
          provider: 'google',
          authType: 'oauth',
          accountLabel: parsedState.accountLabel,
          accountEmail,
          encryptedSecret: encrypted.encryptedRefreshToken,
          encryptionIv: encrypted.encryptionIv,
          encryptionAuthTag: encrypted.encryptionAuthTag,
          scopes,
          status: 'connected',
          lastVerifiedAt: new Date(),
          createdByUserId: ctx.user.id,
        });
      }
    );

    return NextResponse.redirect(
      `${appUrl}/agency/settings/integrations?connected=google`
    );
  } catch (err) {
    return handleApiError(err);
  }
}
