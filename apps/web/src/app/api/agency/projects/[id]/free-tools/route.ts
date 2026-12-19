import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { withTenantContext } from '@seo/db';
import { projects } from '@seo/db/schema';
import {
  buildJsonLdEntitySnippet,
  fetchCruxFieldReport,
  searchWikidataEntities,
  submitIndexNowUrls,
} from '@seo/providers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

const freeToolRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('crux'),
    formFactor: z.enum(['PHONE', 'DESKTOP', 'TABLET', 'ALL']).default('PHONE'),
    mode: z.enum(['origin', 'url']).default('origin'),
    targetUrl: z.string().url().optional(),
  }),
  z.object({
    action: z.literal('wikidata'),
    query: z.string().trim().min(2).max(120),
    language: z.string().min(2).max(5).default('en'),
  }),
  z.object({
    action: z.literal('indexnow'),
    key: z
      .string()
      .regex(/^[a-zA-Z0-9-]{8,128}$/, 'IndexNow key must be 8–128 alphanumeric/hyphen chars'),
    keyLocation: z.string().url().optional(),
    urls: z.array(z.string().url()).min(1).max(200),
  }),
]);

/**
 * Agency-only $0 Free SEO Toolkit endpoint (Chrome UX Report, Wikidata Entities, IndexNow).
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);
    const body = freeToolRequestSchema.parse(await req.json());

    const project = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [row] = await tx
          .select({
            id: projects.id,
            name: projects.name,
            domain: projects.domain,
            normalizedDomain: projects.normalizedDomain,
            targetLanguage: projects.targetLanguage,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        return row ?? null;
      }
    );

    if (!project) {
      throw new AuthError(404, 'Project not found');
    }

    if (body.action === 'crux') {
      const target = body.targetUrl ?? project.domain;
      const report = await fetchCruxFieldReport(target, {
        formFactor: body.formFactor,
        mode: body.mode,
      });
      return NextResponse.json({ action: 'crux', report });
    }

    if (body.action === 'wikidata') {
      const entities = await searchWikidataEntities(body.query, {
        language: body.language || project.targetLanguage,
        limit: 6,
      });
      const jsonLd = buildJsonLdEntitySnippet(
        project.name,
        entities,
        project.domain
      );
      return NextResponse.json({ action: 'wikidata', entities, jsonLd });
    }

    const submission = await submitIndexNowUrls({
      host: project.normalizedDomain,
      key: body.key,
      keyLocation: body.keyLocation,
      urlList: body.urls,
    });
    return NextResponse.json({ action: 'indexnow', submission });
  } catch (err) {
    return handleApiError(err);
  }
}
