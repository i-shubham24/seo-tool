import { NextResponse } from 'next/server';
import { asc, desc, eq } from 'drizzle-orm';
import { Document, HeadingLevel, Packer, Paragraph, Table } from 'docx';
import { withTenantContext } from '@seo/db';
import {
  backlinkOutreachProspects,
  bingBacklinkSnapshots,
  projectCompetitors,
  projects,
} from '@seo/db/schema';
import { loadBacklinkIntel } from '@/lib/backlink-intel';
import { docxHeading, docxPara, makeDocxTable } from '@/lib/docx-helpers';
import { AuthError, handleApiError, requireAgencyRole } from '@/lib/rbac';
import { uuidParamSchema } from '@/lib/schemas';

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const projectId = uuidParamSchema.parse(id);
    const ctx = await requireAgencyRole(req);

    const state = await withTenantContext(
      { orgId: ctx.orgId, userId: ctx.user.id, role: ctx.role },
      async (tx) => {
        const [project] = await tx
          .select({
            id: projects.id,
            name: projects.name,
            domain: projects.domain,
            normalizedDomain: projects.normalizedDomain,
          })
          .from(projects)
          .where(eq(projects.id, projectId));
        if (!project) throw new AuthError(404, 'Project not found');

        const competitors = await tx
          .select({ domain: projectCompetitors.normalizedDomain })
          .from(projectCompetitors)
          .where(eq(projectCompetitors.projectId, projectId))
          .orderBy(asc(projectCompetitors.createdAt));

        const prospects = await tx
          .select({
            sourceUrl: backlinkOutreachProspects.sourceUrl,
            competitorDomain: backlinkOutreachProspects.competitorDomain,
            brokenUrl: backlinkOutreachProspects.brokenUrl,
            anchorText: backlinkOutreachProspects.anchorText,
            status: backlinkOutreachProspects.status,
            recommendedReplacementUrl: backlinkOutreachProspects.recommendedReplacementUrl,
          })
          .from(backlinkOutreachProspects)
          .where(eq(backlinkOutreachProspects.projectId, projectId))
          .orderBy(desc(backlinkOutreachProspects.createdAt))
          .limit(40);

        const [latestBing] = await tx
          .select({
            referringDomainsCount: bingBacklinkSnapshots.referringDomainsCount,
            totalLinksCount: bingBacklinkSnapshots.totalLinksCount,
            snapshotDate: bingBacklinkSnapshots.snapshotDate,
          })
          .from(bingBacklinkSnapshots)
          .where(eq(bingBacklinkSnapshots.projectId, projectId))
          .orderBy(desc(bingBacklinkSnapshots.snapshotDate))
          .limit(1);

        return { project, competitors, prospects, latestBing };
      }
    );

    const intel = await loadBacklinkIntel({
      clientDomain: state.project.normalizedDomain,
      competitors: state.competitors.map((c) => c.domain),
    });

    const summary = intel.profile.summary;
    const children: (Paragraph | Table)[] = [
      docxHeading(
        `Backlinks & Authority Execution Playbook — ${state.project.name}`,
        HeadingLevel.TITLE
      ),
      docxPara(
        `Target Domain: ${state.project.domain} | Generated: ${new Date().toISOString().slice(0, 10)}`
      ),
      docxPara(
        'Purpose: Consolidated backlink profile, broken-link fixes, anchor distribution, competitor link gaps, and outreach targets formatted for engineering & SEO agents.'
      ),

      docxHeading('1. Coding & SEO Agent Action Guidelines', HeadingLevel.HEADING_1),
      docxPara(
        '1. Fix Broken Backlinks & Broken Pages (404s) first: add 301 redirects in Next.js/CMS config for any linked broken URLs so existing link equity is recovered immediately.'
      ),
      docxPara(
        '2. Rebalance Anchor Text & Internal Links: avoid over-optimized exact-match anchors and ensure top linked pages pass internal link equity to commercial priority pages.'
      ),
      docxPara(
        '3. Target Link Gap Domains (Section 4): prioritize high-rank, low-spam domains that already link to 2+ competitors.'
      ),

      docxHeading('2. Link Profile & Competitor Comparison', HeadingLevel.HEADING_1),
      intel.comparison.length > 0
        ? makeDocxTable(
            [
              'Domain',
              'Rank (0-100)',
              'Backlinks',
              'Ref. Domains',
              'Dofollow %',
              'Broken Links',
              'Spam Score',
            ],
            intel.comparison.map((row) => [
              row.isClient ? `${row.domain} (YOU)` : row.domain,
              row.summary ? String(row.summary.rank) : '—',
              row.summary ? row.summary.backlinks.toLocaleString() : '—',
              row.summary ? row.summary.referringDomains.toLocaleString() : '—',
              row.summary ? `${row.summary.dofollowShare}%` : '—',
              row.summary ? String(row.summary.brokenBacklinks) : '—',
              row.summary ? `${row.summary.spamScore}%` : '—',
            ])
          )
        : docxPara('No DataForSEO backlink summary cached yet.'),

      docxPara(
        `Bing Webmaster Snapshot: ${state.latestBing ? `${state.latestBing.referringDomainsCount} referring domains, ${state.latestBing.totalLinksCount} links (${state.latestBing.snapshotDate})` : 'No snapshot synced yet.'}`
      ),

      docxHeading('3. Top Linked Pages & Broken Link Recovery', HeadingLevel.HEADING_1),
      intel.profile.pages.length > 0
        ? makeDocxTable(
            ['Target URL', 'Backlinks', 'Ref. Domains', 'Rank', 'Broken Links'],
            intel.profile.pages.slice(0, 25).map((p) => [
              p.url,
              String(p.backlinks),
              String(p.referringDomains),
              String(p.rank),
              String(p.brokenBacklinks),
            ])
          )
        : docxPara('No top linked pages cached yet. Load the Backlink Profile on the Backlinks page.'),

      docxHeading('4. Anchor Text Distribution', HeadingLevel.HEADING_1),
      intel.profile.anchors.length > 0
        ? makeDocxTable(
            ['Anchor Text', 'Backlinks', 'Ref. Domains', 'Dofollow %'],
            intel.profile.anchors.slice(0, 25).map((a) => [
              a.anchor || '(empty)',
              String(a.backlinks),
              String(a.referringDomains),
              `${a.dofollowShare}%`,
            ])
          )
        : docxPara('No anchor text data cached yet.'),

      docxHeading('5. Competitor Link Gap Opportunities', HeadingLevel.HEADING_1),
      intel.opportunities.rows.length > 0
        ? makeDocxTable(
            ['Referring Domain', 'Rank', 'Spam Score', 'Links To Competitors'],
            intel.opportunities.rows.slice(0, 40).map((o) => [
              o.domain,
              String(o.rank),
              `${o.spamScore}%`,
              o.linksTo.join(', '),
            ])
          )
        : docxPara('Run "Find link opportunities" on the Backlinks page to populate competitor link gaps.'),

      docxHeading('6. Broken-Link Outreach Prospects', HeadingLevel.HEADING_1),
      state.prospects.length > 0
        ? makeDocxTable(
            ['Source URL', 'Competitor', 'Broken URL', 'Anchor', 'Status'],
            state.prospects.map((p) => [
              p.sourceUrl,
              p.competitorDomain,
              p.brokenUrl,
              p.anchorText || '—',
              p.status,
            ])
          )
        : docxPara('No broken-link outreach prospects saved yet.'),
    ];

    const machinePayload = {
      project: {
        name: state.project.name,
        domain: state.project.normalizedDomain,
      },
      summary: summary
        ? {
            rank: summary.rank,
            backlinks: summary.backlinks,
            referringDomains: summary.referringDomains,
            brokenBacklinks: summary.brokenBacklinks,
            brokenPages: summary.brokenPages,
            spamScore: summary.spamScore,
          }
        : null,
      brokenTargetPages: intel.profile.pages
        .filter((p) => p.brokenBacklinks > 0)
        .slice(0, 20),
      topLinkOpportunities: intel.opportunities.rows.slice(0, 25),
    };

    children.push(
      docxHeading('7. Machine-Readable Coding Agent Payload (JSON)', HeadingLevel.HEADING_1),
      docxPara(JSON.stringify(machinePayload, null, 2), { mono: true, size: 16 })
    );

    const doc = new Document({ sections: [{ children }] });
    const buffer = await Packer.toBuffer(doc);
    const slug = state.project.normalizedDomain.replace(/[^a-z0-9.-]/gi, '-');

    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${slug}-backlinks-playbook.docx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
