import { NextResponse } from 'next/server';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getAdminDb, withTenantContext } from '@seo/db';
import { localGridScans, projects } from '@seo/db/schema';
import { findBusinessOnMaps, runLocalGridScan } from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const findSchema = z.object({
  action: z.literal('find'),
  query: z.string().trim().min(2).max(160),
});

const scanSchema = z.object({
  action: z.literal('scan'),
  keyword: z.string().trim().min(1).max(200),
  business: z.object({
    name: z.string().trim().min(1).max(200),
    cid: z.string().regex(/^\d{1,30}$/).nullable().optional(),
    website: z.string().max(300).nullable().optional(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  gridSize: z.union([z.literal(3), z.literal(5), z.literal(7)]),
  spacingKm: z.number().min(0.2).max(20),
});

const bodySchema = z.discriminatedUnion('action', [findSchema, scanSchema]);

async function loadProject(ctx: Awaited<ReturnType<typeof requireAgencyRole>>, projectId: string) {
  return withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, async (tx) => {
    const [row] = await tx.select().from(projects).where(eq(projects.id, projectId));
    return row ?? null;
  });
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const scans = await withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, (tx) =>
      tx
        .select()
        .from(localGridScans)
        .where(eq(localGridScans.projectId, projectId))
        .orderBy(desc(localGridScans.createdAt))
        .limit(20)
    );
    return NextResponse.json({ scans });
  } catch (err) {
    return handleApiError(err);
  }
}

/** Find the business on Google Maps, or run a grid scan (agency roles only, budget-gated). */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = bodySchema.parse(await req.json());
    const project = await loadProject(ctx, projectId);
    if (!project) throw new AuthError(404, 'Project not found');

    const base = {
      db: getAdminDb(),
      organizationId: project.organizationId,
      projectId: project.id,
      userId: ctx.user.id,
      callerRole: ctx.role,
    };

    if (body.action === 'find') {
      const places = await findBusinessOnMaps({
        ...base,
        query: body.query,
        country: project.targetCountry,
        language: project.targetLanguage,
      });
      return NextResponse.json({
        places: places.map((p) => ({
          title: p.title,
          address: p.address ?? null,
          lat: p.latitude ?? null,
          lng: p.longitude ?? null,
          cid: p.cid ?? null,
          website: p.website ?? null,
          rating: p.rating ?? null,
          ratingCount: p.ratingCount ?? null,
        })),
      });
    }

    let domain: string | null = project.normalizedDomain;
    if (body.business.website) {
      try {
        domain = new URL(body.business.website).hostname.replace(/^www\./, '');
      } catch {
        // keep project domain
      }
    }

    const result = await runLocalGridScan({
      ...base,
      keyword: body.keyword,
      target: {
        name: body.business.name,
        cid: body.business.cid ?? null,
        domain,
        lat: body.business.lat,
        lng: body.business.lng,
      },
      gridSize: body.gridSize,
      spacingKm: body.spacingKm,
      country: project.targetCountry,
      language: project.targetLanguage,
    });

    const [saved] = await withTenantContext({ orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role }, (tx) =>
      tx
        .insert(localGridScans)
        .values({
          organizationId: project.organizationId,
          projectId: project.id,
          keyword: body.keyword,
          businessName: body.business.name,
          businessCid: body.business.cid ?? null,
          centerLat: body.business.lat,
          centerLng: body.business.lng,
          gridSize: body.gridSize,
          spacingKm: body.spacingKm.toFixed(2),
          pointsJson: result.points,
          competitorsJson: result.competitors,
          avgRank: result.avgRank !== null ? result.avgRank.toFixed(1) : null,
          foundPoints: result.foundPoints,
          top3Points: result.top3Points,
          costMicroUsd: result.costMicroUsd,
          createdBy: ctx.user.id,
        })
        .returning()
    );
    return NextResponse.json({ scan: saved }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
