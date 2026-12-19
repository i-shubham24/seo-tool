import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { getRedisClient } from '@/lib/queues';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';

const querySchema = z.object({
  label: z.string().trim().min(1).max(120).default('Agency Main Google'),
});

export async function GET(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const url = new URL(req.url);
    const { label } = querySchema.parse({
      label: url.searchParams.get('label') ?? undefined,
    });

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
    if (!clientId) {
      return NextResponse.json(
        {
          error:
            'GOOGLE_CLIENT_ID is not configured in .env. Add it or use Service Account JSON.',
        },
        { status: 400 }
      );
    }

    const state = randomBytes(24).toString('hex');
    const redis = getRedisClient();
    await redis.set(
      `oauth:agency:google:${state}`,
      JSON.stringify({
        userId: ctx.user.id,
        mode: 'agency_shared',
        accountLabel: label,
      }),
      'EX',
      600
    );

    const scopes = [
      'https://www.googleapis.com/auth/webmasters.readonly',
      'https://www.googleapis.com/auth/analytics.readonly',
      'https://www.googleapis.com/auth/userinfo.email',
      ...(process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim()
        ? ['https://www.googleapis.com/auth/adwords']
        : []),
      ...(process.env.GOOGLE_ENABLE_GBP_SCOPE === 'true'
        ? ['https://www.googleapis.com/auth/business.manage']
        : []),
    ];

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${appUrl}/api/agency/integrations/google/agency-callback`,
      response_type: 'code',
      scope: scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
    });

    return NextResponse.redirect(
      `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
    );
  } catch (err) {
    return handleApiError(err);
  }
}
