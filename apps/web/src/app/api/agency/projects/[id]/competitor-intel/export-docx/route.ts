import { NextResponse } from 'next/server';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Document, HeadingLevel, Packer, Paragraph, Table } from 'docx';
import { withTenantContext } from '@seo/db';
import {
  auditIssues,
  auditRuns,
  competitorBattlecards,
  seoTasks,
} from '@seo/db/schema';
import { loadCompetitorIntel } from '@/lib/competitor-intel';
import {
  docxHeading as heading,
  docxPara as para,
  makeDocxTable as makeTable,
} from '@/lib/docx-helpers';
import { handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const view = await loadCompetitorIntel(ctx, projectId);

    const extra = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [latestAudit] = await tx
          .select({
            id: auditRuns.id,
            healthScore: auditRuns.healthScore,
            geoScore: auditRuns.geoScore,
            pagesCrawled: auditRuns.pagesCrawled,
            criticalCount: auditRuns.criticalCount,
            warningCount: auditRuns.warningCount,
            hasLlmsTxt: auditRuns.hasLlmsTxt,
            completedAt: auditRuns.completedAt,
          })
          .from(auditRuns)
          .where(
            and(
              eq(auditRuns.projectId, projectId),
              eq(auditRuns.status, 'completed')
            )
          )
          .orderBy(desc(auditRuns.completedAt))
          .limit(1);

        const rawIssues = latestAudit
          ? await tx
              .select({
                ruleId: auditIssues.ruleId,
                category: auditIssues.category,
                severity: auditIssues.severity,
                title: auditIssues.title,
                recommendation: auditIssues.recommendation,
                url: auditIssues.url,
              })
              .from(auditIssues)
              .where(
                and(
                  eq(auditIssues.auditRunId, latestAudit.id),
                  inArray(auditIssues.severity, ['critical', 'warning'])
                )
              )
              .limit(400)
          : [];

        const openTasks = await tx
          .select({
            title: seoTasks.title,
            category: seoTasks.category,
            priority: seoTasks.priority,
            status: seoTasks.status,
            targetUrl: seoTasks.targetUrl,
            targetKeyword: seoTasks.targetKeyword,
            description: seoTasks.description,
          })
          .from(seoTasks)
          .where(
            and(
              eq(seoTasks.projectId, projectId),
              inArray(seoTasks.status, ['todo', 'in_progress'])
            )
          )
          .orderBy(desc(seoTasks.createdAt))
          .limit(30);

        const battlecards = await tx
          .select({
            competitorDomain: competitorBattlecards.competitorDomain,
            aiAnalysisJson: competitorBattlecards.aiAnalysisJson,
            createdAt: competitorBattlecards.createdAt,
          })
          .from(competitorBattlecards)
          .where(eq(competitorBattlecards.projectId, projectId))
          .orderBy(desc(competitorBattlecards.createdAt))
          .limit(5);

        return { latestAudit, rawIssues, openTasks, battlecards };
      }
    );

    // Group audit issues by ruleId so coding agents get clean batch-fix specs
    const issueMap = new Map<
      string,
      {
        ruleId: string;
        severity: string;
        category: string;
        title: string;
        recommendation: string;
        count: number;
        sampleUrls: string[];
      }
    >();
    for (const row of extra.rawIssues) {
      const existing = issueMap.get(row.ruleId);
      if (existing) {
        existing.count += 1;
        if (existing.sampleUrls.length < 3 && !existing.sampleUrls.includes(row.url)) {
          existing.sampleUrls.push(row.url);
        }
      } else {
        issueMap.set(row.ruleId, {
          ruleId: row.ruleId,
          severity: row.severity,
          category: row.category,
          title: row.title,
          recommendation: row.recommendation ?? '',
          count: 1,
          sampleUrls: [row.url],
        });
      }
    }
    const groupedIssues = Array.from(issueMap.values()).sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
      return b.count - a.count;
    });

    const sovByDomain = new Map(
      view.shareOfVoice.rows.map((r) => [r.domain, r])
    );

    const headToHeadRows = view.overview.map((row) => {
      const sov = sovByDomain.get(row.domain);
      const top3 = row.organic ? row.organic.pos1 + row.organic.pos2to3 : 0;
      const top10 = row.organic
        ? row.organic.pos1 + row.organic.pos2to3 + row.organic.pos4to10
        : 0;
      return [
        row.isClient ? `${row.domain} (YOU)` : row.domain,
        row.organic ? row.organic.etv.toLocaleString() : '—',
        row.organic ? row.organic.keywords.toLocaleString() : '—',
        row.organic ? top3.toLocaleString() : '—',
        row.organic ? top10.toLocaleString() : '—',
        row.organic ? `$${row.organic.trafficValueUsd.toLocaleString()}` : '—',
        row.authority !== null ? row.authority.toFixed(1) : '—',
        row.referringDomains !== null ? row.referringDomains.toLocaleString() : '—',
        sov ? `${sov.visibility}%` : '—',
      ];
    });

    const opportunityKeywords = view.gap.rows
      .filter((r) => r.bucket === 'missing' || r.bucket === 'untapped')
      .slice(0, 60);

    const weakKeywords = view.gap.rows
      .filter((r) => r.bucket === 'weak')
      .slice(0, 30);

    const formatBestCompetitor = (ranks: Record<string, number | null>) => {
      let bestDomain = '—';
      let bestPos: number | null = null;
      for (const [dom, pos] of Object.entries(ranks)) {
        if (pos !== null && (bestPos === null || pos < bestPos)) {
          bestPos = pos;
          bestDomain = dom;
        }
      }
      return bestPos !== null ? `#${bestPos} (${bestDomain})` : '—';
    };

    const children: (Paragraph | Table)[] = [
      heading(
        `Competitor & SEO Execution Playbook — ${view.project.name}`,
        HeadingLevel.TITLE
      ),
      para(
        `Target Domain: ${view.project.domain} | Market: ${view.project.targetCountry}/${view.project.targetLanguage} | Generated: ${new Date().toISOString().slice(0, 10)}`
      ),
      para(
        'Purpose: Consolidated competitor, keyword gap, top-page, and technical SEO specification designed for engineering & coding agents to adapt site routes, metadata, H1/H2 structure, internal links, and schema fixes.'
      ),

      heading('1. Coding Agent Adaptation Guidelines', HeadingLevel.HEADING_1),
      para(
        '1. Prioritize Missing & Untapped commercial/transactional keywords (Section 3A) by creating or expanding dedicated category/product/landing pages and adding matching H1, H2, title, meta description, and FAQ/Product JSON-LD.'
      ),
      para(
        '2. Prioritize Weak keywords (Section 3B) where your site already ranks #11–#60 behind competitors: optimize existing target page title tags, H1/H2 headings, above-the-fold copy, and internal anchor links.'
      ),
      para(
        '3. Resolve Critical and Warning technical SEO issues (Section 5) before launching new content so crawl budget, canonicals, and Core Web Vitals do not suppress rankings.'
      ),

      heading('2. Head-to-Head Competitor Benchmark', HeadingLevel.HEADING_1),
      headToHeadRows.length > 0
        ? makeTable(
            [
              'Domain',
              'Est. Traffic',
              'Keywords',
              'Top 3',
              'Top 10',
              'Traffic Value',
              'Authority',
              'Ref. Domains',
              'SOV',
            ],
            headToHeadRows
          )
        : para('No competitor overview metrics cached yet.'),

      heading(
        `3A. Priority Missing & Untapped Keywords (${opportunityKeywords.length} shown of ${view.gap.counts.missing + view.gap.counts.untapped})`,
        HeadingLevel.HEADING_1
      ),
      opportunityKeywords.length > 0
        ? makeTable(
            ['Keyword', 'Bucket', 'Volume', 'KD', 'Intent', 'Best Competitor'],
            opportunityKeywords.map((k) => [
              k.keyword,
              k.bucket,
              k.searchVolume !== null ? String(k.searchVolume) : '—',
              k.keywordDifficulty !== null ? String(k.keywordDifficulty) : '—',
              k.intent ?? '—',
              formatBestCompetitor(k.competitorPositions),
            ])
          )
        : para('Run "Compare keywords" on the Competitors page to populate keyword gaps.'),

      heading(
        `3B. Weak Keywords — Quick-Win On-Page Optimization (${weakKeywords.length} shown of ${view.gap.counts.weak})`,
        HeadingLevel.HEADING_1
      ),
      weakKeywords.length > 0
        ? makeTable(
            ['Keyword', 'Volume', 'KD', 'Intent', 'Your Rank', 'Best Competitor'],
            weakKeywords.map((k) => [
              k.keyword,
              k.searchVolume !== null ? String(k.searchVolume) : '—',
              k.keywordDifficulty !== null ? String(k.keywordDifficulty) : '—',
              k.intent ?? '—',
              k.clientPosition !== null ? `#${k.clientPosition}` : '—',
              formatBestCompetitor(k.competitorPositions),
            ])
          )
        : para('No weak keywords cached yet.'),

      heading('4. Top Competitor Pages to Reverse-Engineer', HeadingLevel.HEADING_1),
    ];

    const topPageEntries = Object.entries(view.topPages).filter(
      ([domain, entry]) => domain !== view.project.normalizedDomain && entry.rows.length > 0
    );
    if (topPageEntries.length === 0) {
      children.push(para('No competitor top pages cached yet.'));
    } else {
      for (const [domain, entry] of topPageEntries) {
        children.push(heading(`Competitor: ${domain}`, HeadingLevel.HEADING_2));
        children.push(
          makeTable(
            ['Page URL', 'Est. Traffic', 'Keywords', 'Top 3'],
            entry.rows.slice(0, 12).map((p) => [
              p.url,
              String(p.etv),
              String(p.keywords),
              String(p.top3),
            ])
          )
        );
      }
    }

    children.push(
      heading('5. Technical SEO Fixes & Open Sprint Tasks', HeadingLevel.HEADING_1)
    );
    if (extra.latestAudit) {
      children.push(
        para(
          `Latest Audit: Health ${extra.latestAudit.healthScore ?? '—'}/100 | GEO ${extra.latestAudit.geoScore ?? '—'}/100 | ${extra.latestAudit.pagesCrawled} pages | ${extra.latestAudit.criticalCount} critical, ${extra.latestAudit.warningCount} warnings`
        )
      );
    }
    if (groupedIssues.length > 0) {
      children.push(
        makeTable(
          ['Severity', 'Rule', 'Count', 'Issue & Fix Guidance', 'Sample URLs'],
          groupedIssues.slice(0, 25).map((g) => [
            g.severity.toUpperCase(),
            g.ruleId,
            String(g.count),
            `${g.title}${g.recommendation ? ` — ${g.recommendation}` : ''}`,
            g.sampleUrls.join('\n'),
          ])
        )
      );
    } else {
      children.push(para('No critical or warning audit issues found.'));
    }

    if (extra.openTasks.length > 0) {
      children.push(heading('Open SEO Sprint Tasks', HeadingLevel.HEADING_2));
      children.push(
        makeTable(
          ['Priority', 'Status', 'Task', 'Target URL / Keyword'],
          extra.openTasks.map((t) => [
            t.priority.toUpperCase(),
            t.status,
            t.title,
            [t.targetUrl, t.targetKeyword].filter(Boolean).join(' | ') || '—',
          ])
        )
      );
    }

    const machinePayload = {
      project: {
        name: view.project.name,
        domain: view.project.normalizedDomain,
        country: view.project.targetCountry,
        language: view.project.targetLanguage,
      },
      opportunityKeywords: opportunityKeywords.slice(0, 30).map((k) => ({
        keyword: k.keyword,
        bucket: k.bucket,
        volume: k.searchVolume,
        kd: k.keywordDifficulty,
        intent: k.intent,
      })),
      weakKeywords: weakKeywords.slice(0, 20).map((k) => ({
        keyword: k.keyword,
        volume: k.searchVolume,
        clientRank: k.clientPosition,
        clientUrl: k.clientUrl,
        bestCompetitor: formatBestCompetitor(k.competitorPositions),
      })),
      priorityTechnicalFixes: groupedIssues.slice(0, 15).map((g) => ({
        ruleId: g.ruleId,
        severity: g.severity,
        count: g.count,
        title: g.title,
        sampleUrls: g.sampleUrls,
      })),
    };

    children.push(
      heading('6. Machine-Readable Coding Agent Payload (JSON)', HeadingLevel.HEADING_1),
      para(JSON.stringify(machinePayload, null, 2), { mono: true, size: 16 })
    );

    const doc = new Document({
      sections: [{ children }],
    });
    const buffer = await Packer.toBuffer(doc);
    const slug = view.project.normalizedDomain.replace(/[^a-z0-9.-]/gi, '-');

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${slug}-competitor-seo-playbook.docx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
