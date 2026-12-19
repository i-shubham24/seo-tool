import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { clientReports, projects, reportShareLinks } from '@seo/db/schema';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { deleteByIdSchema, uuidParamSchema } from '@/lib/schemas';

const createShareLinkSchema = z.object({
  label: z.string().trim().min(2).max(120),
  reportId: z.string().uuid().optional().nullable(),
  expiresInDays: z.number().int().min(1).max(365).default(30),
});

function sha256(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const links = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .select({
            id: reportShareLinks.id,
            label: reportShareLinks.label,
            reportId: reportShareLinks.reportId,
            expiresAt: reportShareLinks.expiresAt,
            revokedAt: reportShareLinks.revokedAt,
            viewCount: reportShareLinks.viewCount,
            lastViewedAt: reportShareLinks.lastViewedAt,
            createdAt: reportShareLinks.createdAt,
          })
          .from(reportShareLinks)
          .where(eq(reportShareLinks.projectId, projectId))
          .orderBy(desc(reportShareLinks.createdAt))
    );

    return NextResponse.json({ links });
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
    const body = createShareLinkSchema.parse(await req.json());

    const rawToken = randomBytes(24).toString('base64url');
    const tokenHash = sha256(rawToken);
    const expiresAt = new Date(
      Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000
    );

    const created = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({ id: projects.id, organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) {
          throw new AuthError(404, 'Project not found');
        }

        if (body.reportId) {
          const [report] = await tx
            .select({ id: clientReports.id })
            .from(clientReports)
            .where(
              and(
                eq(clientReports.id, body.reportId),
                eq(clientReports.projectId, projectId)
              )
            );
          if (!report) {
            throw new AuthError(404, 'Report not found for this project');
          }
        }

        const [row] = await tx
          .insert(reportShareLinks)
          .values({
            organizationId: project.organizationId,
            projectId,
            reportId: body.reportId ?? null,
            tokenHash,
            label: body.label,
            expiresAt,
            createdByUserId: ctx.user.id,
          })
          .returning({
            id: reportShareLinks.id,
            label: reportShareLinks.label,
            reportId: reportShareLinks.reportId,
            expiresAt: reportShareLinks.expiresAt,
            revokedAt: reportShareLinks.revokedAt,
            viewCount: reportShareLinks.viewCount,
            lastViewedAt: reportShareLinks.lastViewedAt,
            createdAt: reportShareLinks.createdAt,
          });

        return row;
      }
    );

    const baseUrl = (process.env.APP_URL || 'http://localhost:3000').replace(
      /\/+$/,
      ''
    );

    return NextResponse.json(
      {
        link: created,
        sharePath: `/share/${rawToken}`,
        shareUrl: `${baseUrl}/share/${rawToken}`,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = deleteByIdSchema.parse(await req.json());

    await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      (tx) =>
        tx
          .update(reportShareLinks)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(reportShareLinks.id, body.id),
              eq(reportShareLinks.projectId, projectId)
            )
          )
    );

    return NextResponse.json({ revoked: true });
  } catch (err) {
    return handleApiError(err);
  }
}
