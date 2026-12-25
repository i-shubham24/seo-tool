import { NextResponse } from 'next/server';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getAdminDb, withTenantContext } from '@seo/db';
import { globalDomainCache, projectCompetitors, projects } from '@seo/db/schema';
import {
  analyzeEntities,
  buildJsonLdEntitySnippet,
  checkGrammar,
  computeEntityGap,
  detectTechStack,
  domainHash,
  fetchCruxFieldReport,
  fetchCruxHistory,
  fetchTrancoRank,
  languageToolUrl,
  languageVariant,
  lookupSerpWithWaterfall,
  NaturalLanguageUnavailableError,
  normalizeDomain,
  scrapePageWithWaterfall,
  searchWikidataEntities,
  submitIndexNowUrls,
  validateHttpTargetUrl,
} from '@seo/providers';
import { enqueueLighthouseScan, enqueuePageInspection } from '@/lib/queues';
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
  z.object({
    action: z.literal('crux_history'),
    formFactor: z.enum(['PHONE', 'DESKTOP']).default('PHONE'),
    /** Omit for the project's own origin; or a competitor domain. */
    domain: z.string().trim().max(253).optional(),
  }),
  z.object({ action: z.literal('tranco') }),
  z.object({
    action: z.literal('tech_stack'),
    domain: z.string().trim().min(3).max(253),
  }),
  z.object({
    action: z.literal('entity_gap'),
    keyword: z.string().trim().min(2).max(200),
    /** Your page for this keyword; defaults to your ranking URL or homepage. */
    yourUrl: z.string().url().optional(),
  }),
  z.object({
    action: z.literal('grammar'),
    text: z.string().max(20_000).optional(),
    url: z.string().url().optional(),
  }),
  z.object({
    action: z.literal('lighthouse_scan'),
    maxPages: z.number().int().min(1).max(30).default(15),
    formFactor: z.enum(['mobile', 'desktop', 'both']).default('both'),
  }),
  z.object({
    action: z.literal('page_inspect'),
    maxPages: z.number().int().min(1).max(25).default(10),
    /** Phase 2: also ask the AI model to review writing and screenshots (from this client's budget). */
    aiReview: z.boolean().default(false),
  }),
]);

const domainSchema = z
  .string()
  .transform((d) => normalizeDomain(d))
  .pipe(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Enter a domain like example.com'));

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
            targetCountry: projects.targetCountry,
            organizationId: projects.organizationId,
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

    const baseCtx = {
      db: getAdminDb(),
      organizationId: project.organizationId,
      projectId: project.id,
      userId: ctx.user.id,
      callerRole: ctx.role,
    };

    if (body.action === 'crux_history') {
      const domain = body.domain ? domainSchema.parse(body.domain) : project.normalizedDomain;
      const history = await fetchCruxHistory({ origin: `https://${domain.startsWith('www.') ? domain : `www.${domain}`}`, formFactor: body.formFactor });
      // CrUX keys origins exactly; retry without www when that has no data.
      const result = history.available
        ? history
        : await fetchCruxHistory({ origin: `https://${domain.replace(/^www\./, '')}`, formFactor: body.formFactor });
      return NextResponse.json({ action: 'crux_history', history: result });
    }

    if (body.action === 'tranco') {
      const competitors = await withTenantContext(
        { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
        (tx) =>
          tx
            .select({ domain: projectCompetitors.normalizedDomain })
            .from(projectCompetitors)
            .where(eq(projectCompetitors.projectId, project.id))
      );
      const domains = [project.normalizedDomain, ...competitors.map((c) => c.domain)].slice(0, 21);
      const db = getAdminDb();
      const country = project.targetCountry.toUpperCase();
      const ranks = [];
      for (const d of domains) {
        const r = await fetchTrancoRank(d);
        ranks.push(r);
        await db
          .insert(globalDomainCache)
          .values({
            domainHash: domainHash(d, country),
            normalizedDomain: d,
            country,
            rawPayloadJson: { tranco: r },
            provider: 'tranco',
            expiresAt: new Date(Date.now() + 30 * 86_400_000),
          })
          .onConflictDoUpdate({
            target: globalDomainCache.domainHash,
            set: {
              rawPayloadJson: sql`COALESCE(${globalDomainCache.rawPayloadJson}, '{}'::jsonb) || excluded.raw_payload_json`,
            },
          });
      }
      return NextResponse.json({ action: 'tranco', ranks });
    }

    if (body.action === 'tech_stack') {
      const domain = domainSchema.parse(body.domain);
      const result = await detectTechStack(`https://${domain}/`);
      return NextResponse.json({ action: 'tech_stack', ...result });
    }

    if (body.action === 'entity_gap') {
      const serp = await lookupSerpWithWaterfall({
        ...baseCtx,
        query: body.keyword,
        country: project.targetCountry,
        language: project.targetLanguage,
        depth: 10,
      });
      const host = project.normalizedDomain.replace(/^www\./, '');
      const isOwn = (u: string) => {
        try {
          return new URL(u).hostname.replace(/^www\./, '') === host;
        } catch {
          return false;
        }
      };
      const yourUrl = body.yourUrl ?? serp.data.find((r) => isOwn(r.url))?.url ?? `https://${project.normalizedDomain}/`;
      const competitorUrls = serp.data.filter((r) => !isOwn(r.url)).slice(0, 5).map((r) => r.url);
      const pages = await Promise.all(
        [yourUrl, ...competitorUrls].map(async (url) => {
          try {
            const safe = await validateHttpTargetUrl(url);
            const scraped = await scrapePageWithWaterfall({ ...baseCtx, url: safe });
            return { url, text: `${scraped.data.title ?? ''}\n${scraped.data.cleanMarkdown}` };
          } catch {
            return { url, text: '' };
          }
        })
      );
      try {
        const [mine, ...theirs] = await Promise.all(pages.map((p) => (p.text ? analyzeEntities(p.text) : Promise.resolve([]))));
        const analysed = theirs.filter((t) => t.length > 0);
        const gap = computeEntityGap(mine ?? [], analysed);
        return NextResponse.json({
          action: 'entity_gap',
          keyword: body.keyword,
          yourUrl,
          competitorUrls,
          analysedCompetitors: analysed.length,
          ...gap,
        });
      } catch (err) {
        if (err instanceof NaturalLanguageUnavailableError) {
          return NextResponse.json({ error: err.message }, { status: 422 });
        }
        throw err;
      }
    }

    if (body.action === 'grammar') {
      if (!languageToolUrl() && process.env.MOCK_SIDECARS !== 'true') {
        return NextResponse.json({ error: 'LanguageTool is not running (LANGUAGETOOL_URL is not set).' }, { status: 422 });
      }
      let text = body.text ?? '';
      if (!text && body.url) {
        const safe = await validateHttpTargetUrl(body.url);
        const scraped = await scrapePageWithWaterfall({ ...baseCtx, url: safe });
        text = scraped.data.cleanMarkdown
          .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
          .replace(/[#*_>`|]/g, ' ');
      }
      if (!text.trim()) return NextResponse.json({ error: 'Paste some text or give a page URL.' }, { status: 400 });
      const language = languageVariant(project.targetLanguage, project.targetCountry);
      const issues = await checkGrammar(text, language);
      return NextResponse.json({ action: 'grammar', language, checkedChars: Math.min(text.length, 20_000), issues });
    }

    if (body.action === 'page_inspect') {
      const jobId = await enqueuePageInspection({
        projectId: project.id,
        organizationId: project.organizationId,
        maxPages: body.maxPages,
        aiReview: body.aiReview,
      });
      return NextResponse.json({ action: 'page_inspect', queued: true, jobId }, { status: 202 });
    }

    if (body.action === 'lighthouse_scan') {
      const formFactors: Array<'mobile' | 'desktop'> =
        body.formFactor === 'both' ? ['mobile', 'desktop'] : [body.formFactor];
      const jobIds = await Promise.all(
        formFactors.map((ff) =>
          enqueueLighthouseScan({
            projectId: project.id,
            organizationId: project.organizationId,
            maxPages: body.maxPages,
            formFactor: ff,
          })
        )
      );
      return NextResponse.json(
        { action: 'lighthouse_scan', queued: true, jobId: jobIds[0], jobIds },
        { status: 202 }
      );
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
