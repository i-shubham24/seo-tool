import { NextResponse } from 'next/server';
import { APIError } from 'better-auth/api';
import { auth } from '@/lib/auth';
import { BadRequestError, handleApiError, requireSession } from '@/lib/rbac';
import { changeOwnPasswordSchema } from '@/lib/schemas';

/**
 * Changes the signed-in user's own password (used for the shared agency admin login).
 * Better Auth verifies the current password; the new one is never logged or returned.
 */
export async function POST(req: Request) {
  try {
    await requireSession(req);
    const body = changeOwnPasswordSchema.parse(await req.json());
    try {
      await auth.api.changePassword({
        body: {
          currentPassword: body.currentPassword,
          newPassword: body.newPassword,
          revokeOtherSessions: body.signOutOthers,
        },
        headers: req.headers,
      });
    } catch (e) {
      if (e instanceof APIError) {
        const msg = (e.body as { message?: string } | undefined)?.message ?? '';
        throw new BadRequestError(
          /invalid password/i.test(msg) ? 'The current password is incorrect' : msg || 'Could not change the password'
        );
      }
      throw e;
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
