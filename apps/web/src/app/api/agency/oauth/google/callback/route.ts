import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { encryptSecret, withTenantContext } from '@seo/db';
import { projectIntegrations, projects } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';

const stateCookieSchema = z.object({
  state: z.string().min(1),
  projectId: z.string().uuid(),
  provider: z.enum(['google_gsc', 'google_ga4']),
});

const tokenResponseSchema = z.object({
  refresh_token: z.string().min(1),
  scope: z.string().optional(),
});

export async function GET(req: Request) {
  try {
    const ctx = await requireAgencyRole(req);
    const url = new URL(req.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');

    const cookieStore = await cookies();
    const rawCookie = cookieStore.get('google_oauth_state')?.value;
    if (!rawCookie || !code || !state) {
      return NextResponse.json(
        { error: 'Missing OAuth callback code or state' },
        { status: 400 }
      );
    }

    const parsedState = stateCookieSchema.parse(JSON.parse(rawCookie));
    if (parsedState.state !== state) {
      return NextResponse.json({ error: 'Invalid OAuth state' }, { status: 400 });
    }
    cookieStore.delete('google_oauth_state');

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
        redirect_uri: `${appUrl}/api/agency/oauth/google/callback`,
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
    const encrypted = encryptSecret(tokens.refresh_token);

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, parsedState.projectId));

        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        await tx
          .insert(projectIntegrations)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            provider: parsedState.provider,
            encryptedRefreshToken: encrypted.encryptedRefreshToken,
            encryptionIv: encrypted.encryptionIv,
            encryptionAuthTag: encrypted.encryptionAuthTag,
            scopes: tokens.scope ?? null,
            connectedByUserId: ctx.user.id,
            status: 'connected',
          })
          .onConflictDoUpdate({
            target: [projectIntegrations.projectId, projectIntegrations.provider],
            set: {
              encryptedRefreshToken: encrypted.encryptedRefreshToken,
              encryptionIv: encrypted.encryptionIv,
              encryptionAuthTag: encrypted.encryptionAuthTag,
              scopes: tokens.scope ?? null,
              connectedByUserId: ctx.user.id,
              status: 'connected',
              lastError: null,
              updatedAt: new Date(),
            },
          });
      }
    );

    return NextResponse.redirect(
      `${appUrl}/agency/projects/${parsedState.projectId}?tab=integrations`
    );
  } catch (err) {
    return handleApiError(err);
  }
}
