import { NextResponse } from 'next/server';
import { withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import { handleApiError, requireSuperAdmin } from '@/lib/rbac';
import { createProjectSchema, normalizeDomain } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    const ctx = await requireSuperAdmin(req);
    const body = createProjectSchema.parse(await req.json());
    const normalized = normalizeDomain(body.domain);

    if (!normalized) {
      return NextResponse.json({ error: 'Invalid domain' }, { status: 400 });
    }

    const [created] = await withTenantContext(
      { orgId: body.organizationId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .insert(projects)
          .values({
            organizationId: body.organizationId,
            name: body.name,
            domain: body.domain.trim(),
            normalizedDomain: normalized,
            gscPropertyUri: body.gscPropertyUri ?? null,
            ga4PropertyId: body.ga4PropertyId ?? null,
            bingSiteUrl: body.bingSiteUrl ?? null,
            targetCountry: body.targetCountry,
            targetLanguage: body.targetLanguage,
          })
          .returning()
    );

    return NextResponse.json({ project: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
