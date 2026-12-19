import { NextResponse } from 'next/server';
import { asc } from 'drizzle-orm';
import { projects } from '@seo/db/schema';
import { getTenantDb, handleApiError } from '@/lib/rbac';

export async function GET(req: Request) {
  try {
    const { ctx, run } = await getTenantDb(req);
    const rows = await run((tx) =>
      tx
        .select()
        .from(projects)
        .orderBy(asc(projects.name))
    );
    return NextResponse.json({
      organization: ctx.organization,
      role: ctx.role,
      projects: rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
