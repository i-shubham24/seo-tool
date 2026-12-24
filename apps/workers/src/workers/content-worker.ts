import { and, eq, gt } from 'drizzle-orm';
import {
  runCompetitorGapBrief,
  type CompetitorGapBriefOutput,
} from '@seo/ai';
import { getAdminDb, type Database } from '@seo/db';
import {
  contentBriefs,
  globalKeywordCache,
  projects,
} from '@seo/db/schema';
import {
  keywordHash,
  lookupSerpWithWaterfall,
  scrapePageWithWaterfall,
  type CircuitBreakerStore,
} from '@seo/providers';
import { createDbBudgetChecker, createDbLedgerWriter } from '../ai-ledger.js';
import { ContentJobPayloadSchema, type ContentJobPayload } from '../queues.js';

function formatBriefMarkdown(
  keyword: string,
  brief: CompetitorGapBriefOutput
): string {
  const lines: string[] = [
    `# Content Brief: ${keyword}`,
    '',
    `- **Search Intent:** ${brief.searchIntent}`,
    `- **Target Word Count:** ${brief.targetWordCountRange}`,
    '',
    '## Recommended Title Tags',
    ...brief.recommendedTitleTags.map((t) => `- ${t}`),
    '',
    '## Unique Angle (Information Gain)',
    brief.uniqueAngle,
    '',
    '## Content Outline',
  ];

  for (const sec of brief.outlineH2H3) {
    lines.push(`${sec.level === 2 ? '###' : '####'} ${sec.heading}`);
    lines.push(`*Purpose:* ${sec.purpose}`);
    for (const pt of sec.keyPoints) {
      lines.push(`- ${pt}`);
    }
    if (sec.targetEntities.length > 0) {
      lines.push(`- *Entities:* ${sec.targetEntities.join(', ')}`);
    }
    lines.push('');
  }

  lines.push('## Required Entities');
  lines.push(brief.requiredEntities.map((e) => `- ${e}`).join('\n'));
  lines.push('');
  lines.push('## CORE-EEAT Checklist');
  lines.push(brief.coreEeatChecklist.map((c) => `- [ ] ${c}`).join('\n'));

  return lines.join('\n');
}

export interface ContentWorkerResult {
  briefId: string;
  targetKeyword: string;
  serpUrlsCount: number;
  scrapedPagesCount: number;
  modelUsed: string;
}

export async function processContentJob(
  rawPayload: unknown,
  deps: {
    db?: Database;
    circuitStore?: CircuitBreakerStore;
  } = {}
): Promise<ContentWorkerResult> {
  const payload: ContentJobPayload = ContentJobPayloadSchema.parse(rawPayload);
  const db = deps.db ?? getAdminDb();

  const [project] = await db
    .select({
      id: projects.id,
      organizationId: projects.organizationId,
      name: projects.name,
      normalizedDomain: projects.normalizedDomain,
    })
    .from(projects)
    .where(eq(projects.id, payload.projectId));

  if (!project) {
    throw new Error(`Project ${payload.projectId} not found`);
  }

  // 1. Fetch Top 10 organic URLs via 3-step Waterfall
  const serpRes = await lookupSerpWithWaterfall({
    db,
    organizationId: payload.organizationId,
    projectId: payload.projectId,
    userId: payload.userId ?? null,
    callerRole: 'worker_system',
    forceRefresh: payload.forceRefresh,
    query: payload.targetKeyword,
    country: payload.country,
    language: payload.language,
    depth: 10,
    circuitStore: deps.circuitStore,
  });

  const top10Urls = serpRes.data.slice(0, 10);

  // 2. Check cached keyword metrics (if present in global_keyword_cache)
  const kwHash = keywordHash(
    payload.targetKeyword,
    payload.country,
    payload.language
  );
  const [cachedKw] = await db
    .select()
    .from(globalKeywordCache)
    .where(
      and(
        eq(globalKeywordCache.keywordHash, kwHash),
        gt(globalKeywordCache.expiresAt, new Date())
      )
    );

  // 3. Scrape up to 10 SSRF-validated URLs via Crawl4AI (14d cache)
  const scrapedPages: Array<{
    rank: number;
    url: string;
    title: string | null;
    metaDescription: string | null;
    h1Tags: string[];
    headings: Array<{ level: number; text: string }>;
    schemaTypes: string[];
    wordCount: number;
    cleanMarkdown: string;
  }> = [];

  for (const item of top10Urls) {
    try {
      const scraped = await scrapePageWithWaterfall({
        db,
        organizationId: payload.organizationId,
        projectId: payload.projectId,
        userId: payload.userId ?? null,
        callerRole: 'worker_system',
        url: item.url,
      });
      scrapedPages.push({
        rank: item.rank,
        ...scraped.data,
        cleanMarkdown: scraped.data.cleanMarkdown.slice(0, 8_000),
      });
    } catch {
      // Skip individual failing/SSRF-blocked URLs gracefully
    }
  }

  if (top10Urls.length >= 2 && scrapedPages.length < 2) {
    throw new Error(
      `Insufficient competitor scrapes succeeded (${scrapedPages.length}/2 required)`
    );
  }

  // 4. Run Quality AI Skill (`competitor-gap-brief`)
  const aiRes = await runCompetitorGapBrief({
    organizationId: payload.organizationId,
    projectId: payload.projectId,
    userId: payload.userId ?? null,
    contextData: {
      targetKeyword: payload.targetKeyword,
      country: payload.country,
      language: payload.language,
      keywordMetrics: cachedKw
        ? {
            searchVolume: cachedKw.searchVolume,
            cpcMicroUsd: cachedKw.cpcMicroUsd,
            keywordDifficulty: cachedKw.keywordDifficulty,
            searchIntent: cachedKw.searchIntent,
          }
        : null,
      competitorPages: scrapedPages,
      clientContext: {
        projectName: project.name,
        domain: project.normalizedDomain,
      },
      sampleNote:
        scrapedPages.length < 3
          ? 'Fewer than 3 competitor scrapes succeeded; note limited sample.'
          : undefined,
    },
    ledgerWriter: createDbLedgerWriter(db),
    budgetChecker: createDbBudgetChecker(db),
  });

  const briefMarkdown = formatBriefMarkdown(payload.targetKeyword, aiRes.output);

  const [created] = await db
    .insert(contentBriefs)
    .values({
      organizationId: payload.organizationId,
      projectId: payload.projectId,
      targetKeyword: payload.targetKeyword,
      country: payload.country.toUpperCase(),
      language: payload.language.toLowerCase(),
      // The briefs page lists plain links, so store the URLs only.
      serpUrlsJson: top10Urls.map((r) => r.url),
      briefMarkdown,
      structuredBriefJson: aiRes.output,
      modelUsed: aiRes.modelId,
      createdByUserId: payload.userId ?? null,
    })
    .returning({ id: contentBriefs.id });

  return {
    briefId: created?.id ?? 'created',
    targetKeyword: payload.targetKeyword,
    serpUrlsCount: top10Urls.length,
    scrapedPagesCount: scrapedPages.length,
    modelUsed: aiRes.modelId,
  };
}
