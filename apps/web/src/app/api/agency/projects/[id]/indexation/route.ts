import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects, urlInspectionSnapshots } from '@seo/db/schema';
import { inspectGscUrl, resolveProjectCredential } from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const inspectRequestSchema = z.object({
  url: z.string().url(),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const snapshots = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select()
          .from(urlInspectionSnapshots)
          .where(eq(urlInspectionSnapshots.projectId, projectId))
          .orderBy(desc(urlInspectionSnapshots.inspectedAt))
          .limit(30)
    );

    return NextResponse.json({ snapshots });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = inspectRequestSchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select({
            id: projects.id,
            organizationId: projects.organizationId,
            gscPropertyUri: projects.gscPropertyUri,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    const hostNoWww = new URL(body.url).hostname.toLowerCase().replace(/^www\./, '');
    if (hostNoWww !== project.normalizedDomain.replace(/^www\./, '')) {
      return NextResponse.json(
        { error: `URL must belong to ${project.normalizedDomain}` },
        { status: 400 }
      );
    }

    if (!project.gscPropertyUri && process.env.MOCK_FREE_PROVIDERS !== 'true') {
      return NextResponse.json(
        { error: 'Connect a Google Search Console property first in Data Sources.' },
        { status: 400 }
      );
    }

    let accessToken: string | undefined;
    if (process.env.MOCK_FREE_PROVIDERS !== 'true') {
      const cred = await resolveProjectCredential(project.id, 'google_gsc');
      if (!cred || cred.authType === 'api_key') {
        return NextResponse.json(
          { error: 'No Google OAuth / Service Account credential linked for this project.' },
          { status: 400 }
        );
      }
      accessToken = cred.accessToken;
    }

    const result = await inspectGscUrl({
      gscPropertyUri: project.gscPropertyUri ?? `sc-domain:${project.normalizedDomain}`,
      inspectionUrl: body.url,
      accessToken,
    });

    const saved = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .insert(urlInspectionSnapshots)
          .values({
            organizationId: project.organizationId,
            projectId: project.id,
            inspectedUrl: result.inspectedUrl,
            verdict: result.verdict,
            coverageState: result.coverageState,
            indexingState: result.indexingState,
            pageFetchState: result.pageFetchState,
            lastCrawlTime: result.lastCrawlTime ? new Date(result.lastCrawlTime) : null,
            googleCanonical: result.googleCanonical,
            userCanonical: result.userCanonical,
            mobileUsabilityVerdict: result.mobileUsabilityVerdict,
            richResultsVerdict: result.richResultsVerdict,
            rawJson: result,
          })
          .returning();
        return row;
      }
    );

    return NextResponse.json({ snapshot: saved }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
