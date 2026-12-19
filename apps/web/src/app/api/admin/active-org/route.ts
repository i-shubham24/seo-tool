import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getAppDb } from '@seo/db';
import { organization, session } from '@seo/db/schema';
import { AuthError, handleApiError, requireSuperAdmin } from '@/lib/rbac';

const switchOrgSchema = z.object({
  organizationId: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = switchOrgSchema.parse(await req.json());
    const db = getAppDb();

    const [org] = await db
      .select({ id: organization.id, isArchived: organization.isArchived })
      .from(organization)
      .where(eq(organization.id, body.organizationId));

    if (!org || org.isArchived) {
      throw new AuthError(404, 'Organization not found');
    }

    await db
      .update(session)
      .set({ activeOrganizationId: org.id, updatedAt: new Date() })
      .where(eq(session.id, ctx.sessionId));

    return NextResponse.json({ activeOrganizationId: org.id });
  } catch (err) {
    return handleApiError(err);
  }
}
