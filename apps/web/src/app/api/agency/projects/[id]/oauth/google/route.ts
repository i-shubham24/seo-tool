import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const querySchema = z.object({
  provider: z.enum(['google_gsc', 'google_ga4']).default('google_gsc'),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    await requireAgencyRole(req);
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);

    const url = new URL(req.url);
    const { provider } = querySchema.parse({
      provider: url.searchParams.get('provider') ?? 'google_gsc',
    });

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
    if (!clientId) {
      return NextResponse.json(
        {
          error:
            'GOOGLE_CLIENT_ID is not configured in .env. Use manual token entry or set Google OAuth env vars.',
        },
        { status: 400 }
      );
    }

    const state = randomBytes(16).toString('hex');
    const cookieStore = await cookies();
    cookieStore.set(
      'google_oauth_state',
      JSON.stringify({ state, projectId, provider }),
      {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 600,
        path: '/',
      }
    );

    const scope =
      provider === 'google_gsc'
        ? 'https://www.googleapis.com/auth/webmasters.readonly'
        : 'https://www.googleapis.com/auth/analytics.readonly';

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: `${appUrl}/api/agency/oauth/google/callback`,
      response_type: 'code',
      scope,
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
