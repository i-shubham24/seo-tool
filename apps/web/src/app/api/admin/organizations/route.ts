import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { getAppDb } from '@seo/db';
import { organization } from '@seo/db/schema';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';
import {
  createOrganizationSchema,
  updateOrganizationSchema,
} from '@/lib/schemas';

export async function GET(req: Request) {
  try {
    await requireSuperAdmin(req);
    const db = getAppDb();
    const orgs = await db
      .select()
      .from(organization)
      .orderBy(asc(organization.name));
    return NextResponse.json({ organizations: orgs });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    await requireSuperAdmin(req);
    const body = createOrganizationSchema.parse(await req.json());
    const db = getAppDb();

    const [created] = await db
      .insert(organization)
      .values({
        id: randomUUID(),
        name: body.name,
        slug: body.slug,
        whiteLabelLogoUrl: body.whiteLabelLogoUrl ?? null,
        primaryColor: body.primaryColor,
        monthlyApiBudgetCents: body.monthlyApiBudgetCents,
      })
      .returning();

    return NextResponse.json({ organization: created }, { status: 201 });
  } catch (err) {
    const pg = (err as { code?: string; cause?: { code?: string } }) ?? {};
    if (pg.code === '23505' || pg.cause?.code === '23505') {
      return NextResponse.json({ error: 'A client with that short name (slug) already exists' }, { status: 409 });
    }
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    await requireSuperAdmin(req);
    const body = updateOrganizationSchema.parse(await req.json());
    const db = getAppDb();

    const [updated] = await db
      .update(organization)
      .set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.whiteLabelLogoUrl !== undefined
          ? { whiteLabelLogoUrl: body.whiteLabelLogoUrl }
          : {}),
        ...(body.primaryColor !== undefined
          ? { primaryColor: body.primaryColor }
          : {}),
        ...(body.monthlyApiBudgetCents !== undefined
          ? { monthlyApiBudgetCents: body.monthlyApiBudgetCents }
          : {}),
        ...(body.isArchived !== undefined
          ? { isArchived: body.isArchived }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(organization.id, body.id))
      .returning();

    return NextResponse.json({ organization: updated });
  } catch (err) {
    return handleApiError(err);
  }
}
