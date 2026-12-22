import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { assertClientSafeAuditCopy, sanitizeAuditReportCopy } from './report-copy.js';
import { SEVERITY_ACTION, type AuditSeverityLevel, type ClientAuditReport } from './report-normalizer.js';

/**
 * Client-facing technical audit as a Word document. Every string is sanitized, and the
 * full rendered text passes the internal-tool leak check before the file is produced.
 */

const FONT = 'Arial';
const C = { ink: '111827', mute: '6B7280', line: 'D1D5DB', head: 'F3F4F6' };
const SEV: Record<AuditSeverityLevel, { label: string; color: string; bg: string }> = {
  critical: { label: 'Critical', color: 'B91C1C', bg: 'FEE2E2' },
  warning: { label: 'Warning', color: '92400E', bg: 'FEF3C7' },
  info: { label: 'Info / Optional', color: '1E40AF', bg: 'DBEAFE' },
};

const MAX_URLS_IN_DETAILS = 15;

export function categoryLabel(c: string): string {
  const map: Record<string, string> = {
    structured_data: 'Structured data',
    agent_experience: 'AI / agents',
    images_and_media: 'Images',
    on_page_seo: 'On-page SEO',
    crawling_and_indexing: 'Crawling & indexing',
    domain_and_email_trust: 'Domain & email',
    i18n: 'Localisation',
  };
  return map[c] ?? c.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
}

export function formatCrawlDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The "how to work through this" steps shared by DOCX and HTML exports. */
export const AUDIT_WORKFLOW_STEPS = [
  'Fix Critical items first. They block rich results, risk a manual action, or tell search engines something wrong about the business.',
  'Scope tells you how much work a row is. A Sitewide or Template row is solved by one shared code change (layout, header, footer or page template) that fixes every listed page at once. A Page-specific row is fixed page by page.',
  'Then work through Warnings: Sitewide and Template rows first, because one change clears many pages.',
  'Info / Optional rows are advisory. Review them, but they are not urgent.',
  'Use the Owner and Status columns to assign and track work, then re-run the audit: fixed items drop off automatically.',
];

export function scopeAndMethodText(report: ClientAuditReport): string {
  return `Automated technical crawl completed on ${formatCrawlDate(report.crawlDate)}: ${report.pagesAudited} pages audited, sampled from the URLs in the XML sitemap. Products and category pages share templates, so Template and Sitewide fixes also apply to pages that were not individually crawled.`;
}

export async function buildAuditReportDocx(report: ClientAuditReport): Promise<Buffer> {
  const allText: string[] = [];
  const s = (t: string | null | undefined) => {
    const clean = sanitizeAuditReportCopy(t ?? '');
    allText.push(clean);
    return clean;
  };
  const text = (t: string, o: Record<string, unknown> = {}) => new TextRun({ text: s(t), font: FONT, ...o });
  const p = (runs: TextRun[] | string, o: Record<string, unknown> = {}) =>
    new Paragraph({ children: typeof runs === 'string' ? [text(runs)] : runs, spacing: { after: 120 }, ...o });
  const border = { style: BorderStyle.SINGLE, size: 4, color: C.line };
  const borders = { top: border, bottom: border, left: border, right: border };
  const cell = (content: Paragraph | TextRun | string, width: number, fill?: string) =>
    new TableCell({
      children: [
        content instanceof Paragraph
          ? content
          : new Paragraph({ children: [content instanceof TextRun ? content : text(content, { size: 18 })], spacing: { after: 0 } }),
      ],
      width: { size: width, type: WidthType.DXA },
      borders,
      margins: { top: 80, bottom: 80, left: 100, right: 100 },
      ...(fill ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill } } : {}),
    });
  const table = (widths: number[], header: string[], rows: Array<Array<Paragraph | TextRun | string>>) =>
    new Table({
      width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
      columnWidths: widths,
      rows: [
        new TableRow({ tableHeader: true, children: header.map((h, i) => cell(text(h, { bold: true, size: 18 }), widths[i]!, C.head)) }),
        ...rows.map((r) => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, widths[i]!)) })),
      ],
    });
  const chip = (sev: AuditSeverityLevel) =>
    text(` ${SEV[sev].label} `, { bold: true, size: 18, color: SEV[sev].color, shading: { type: ShadingType.CLEAR, color: 'auto', fill: SEV[sev].bg } });

  const fixes = report.fixes;
  const counts = fixes.reduce<Record<string, number>>((a, f) => ((a[f.severity] = (a[f.severity] ?? 0) + 1), a), {});
  const children: Array<Paragraph | Table> = [];

  // ---- Summary
  children.push(
    new Paragraph({ heading: HeadingLevel.TITLE, children: [text(`${report.projectName}: technical SEO audit`)] }),
    p([text(`${report.domain}  ·  crawled ${formatCrawlDate(report.crawlDate)}  ·  ${report.pagesAudited} pages audited`, { color: C.mute })], { spacing: { after: 240 } }),
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [text('Summary')] }),
    p(
      `The site scores ${report.healthScore ?? 'n/a'}/100 for technical health and ${report.aiReadinessScore ?? 'n/a'}/100 for AI-search readiness. ` +
        `The crawl found ${fixes.length} distinct problems: ${counts.critical ?? 0} critical, ${counts.warning ?? 0} warnings and ${counts.info ?? 0} informational. ` +
        'Each problem lists what is wrong, the exact errors found, how to fix it, and the pages affected.'
    ),
    table(
      [2329, 2328, 2329, 2328],
      ['Health score', 'AI-search readiness', 'Pages audited', 'llms.txt'],
      [[
        text(`${report.healthScore ?? 'n/a'} / 100`, { bold: true, size: 28 }),
        text(`${report.aiReadinessScore ?? 'n/a'} / 100`, { bold: true, size: 28 }),
        text(String(report.pagesAudited), { bold: true, size: 28 }),
        text(report.hasLlmsTxt === null ? 'Unknown' : report.hasLlmsTxt ? 'Found' : 'Missing', { bold: true, size: 28 }),
      ]]
    ),
    p('')
  );

  const cats = Object.entries(report.categoryScores).sort((a, b) => a[1] - b[1]);
  if (cats.length > 0) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [text('Scores by area (lowest first)')] }));
    const half = Math.ceil(cats.length / 2);
    const rows: Array<Array<TextRun | string>> = [];
    for (let i = 0; i < half; i++) {
      const a = cats[i]!;
      const b = cats[i + half];
      const score = (n: number) => text(String(n), { bold: n < 90, size: 18, color: n < 90 ? 'B91C1C' : C.ink });
      rows.push([categoryLabel(a[0]), score(a[1]), b ? categoryLabel(b[0]) : '', b ? score(b[1]) : '']);
    }
    children.push(table([3157, 1500, 3157, 1500], ['Area', 'Score', 'Area', 'Score'], rows), p(''));
  }

  children.push(
    new Paragraph({ heading: HeadingLevel.HEADING_2, children: [text('How to work through this')] }),
    ...AUDIT_WORKFLOW_STEPS.map(
      (t) => new Paragraph({ numbering: { reference: 'steps', level: 0 }, children: [text(t)], spacing: { after: 80 } })
    ),
    new Paragraph({ children: [new PageBreak()] })
  );

  // ---- Fix list
  children.push(
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [text('Fix list')] }),
    p([text('One row per problem, in priority order. Details for each numbered item follow.', { color: C.mute })]),
    table(
      [460, 1250, 3350, 1050, 760, 1200, 1244],
      ['#', 'Priority', 'Problem', 'Scope', 'Pages', 'Owner', 'Status'],
      fixes.map((f, i) => [
        String(i + 1),
        new Paragraph({ children: [chip(f.severity)], spacing: { after: 0 } }),
        new Paragraph({
          children: [text(f.title, { size: 18 }), text(`  (${categoryLabel(f.category)})`, { size: 16, color: C.mute })],
          spacing: { after: 0 },
        }),
        f.scope,
        String(f.affectedPages),
        '',
        '',
      ])
    ),
    new Paragraph({ children: [new PageBreak()] })
  );

  // ---- Fix details
  children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [text('Fix details')] }));
  fixes.forEach((f, i) => {
    children.push(
      new Paragraph({ heading: HeadingLevel.HEADING_2, children: [text(`${i + 1}. ${f.title}`)] }),
      p([
        chip(f.severity),
        text(
          `   ${SEVERITY_ACTION[f.severity]}  ·  ${f.scope}  ·  ${categoryLabel(f.category)}  ·  ${f.affectedPages} page${f.affectedPages === 1 ? '' : 's'} affected`,
          { size: 18, color: C.mute }
        ),
      ])
    );
    if (f.description) children.push(p([text('What this checks: ', { bold: true }), text(f.description)]));
    if (f.evidence.length > 0) {
      children.push(p([text('Errors found:', { bold: true })], { spacing: { after: 40 } }));
      for (const e of f.evidence) {
        children.push(
          new Paragraph({
            numbering: { reference: 'bullets', level: 0 },
            children: [
              text(e.label, { size: 18 }),
              text(`  (${e.pages} page${e.pages === 1 ? '' : 's'})`, { size: 16, color: C.mute }),
            ],
            spacing: { after: 20 },
          })
        );
      }
      children.push(p(''));
    }
    if (f.recommendation) children.push(p([text('How to fix: ', { bold: true }), text(f.recommendation)]));
    if (f.guidance) children.push(p([text('Action guidance: ', { bold: true }), text(f.guidance)]));
    if (f.scope !== 'Page-specific') {
      children.push(p([text(`${f.scope} fix: one shared code change resolves every page below.`, { size: 18, italics: true, color: C.mute })]));
    }
    const urls = f.urls.slice(0, MAX_URLS_IN_DETAILS);
    if (urls.length > 0) {
      children.push(p([text('Affected pages:', { bold: true })], { spacing: { after: 40 } }));
      for (const u of urls) {
        children.push(
          new Paragraph({ numbering: { reference: 'bullets', level: 0 }, children: [text(u.replace(/^https?:\/\//, ''), { size: 18 })], spacing: { after: 20 } })
        );
      }
      const more = f.affectedPages - urls.length;
      if (more > 0) {
        children.push(p([text(`…and ${more} more. The full list is in the platform under Site Health → Issues.`, { size: 18, color: C.mute, italics: true })]));
      }
    }
    children.push(
      new Paragraph({
        children: [text(`Reference: ${f.ruleId}`, { size: 16, color: C.mute })],
        spacing: { after: 240 },
        border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 8 } },
      })
    );
  });

  // ---- Scope and method
  children.push(
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [text('Scope and method')] }),
    p(scopeAndMethodText(report)),
    p('After the first round of fixes, run a full audit (up to 500 pages) to confirm coverage across every product page.')
  );

  assertClientSafeAuditCopy(allText.join('\n'));

  const doc = new Document({
    creator: 'SEO audit',
    title: s(`${report.projectName} technical SEO audit`),
    styles: {
      default: { document: { run: { font: FONT, size: 21, color: C.ink } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', next: 'Normal', run: { font: FONT, size: 44, bold: true }, paragraph: { spacing: { before: 0, after: 80 }, keepNext: true } },
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 30, bold: true }, paragraph: { spacing: { before: 280, after: 140 }, keepNext: true, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 24, bold: true }, paragraph: { spacing: { before: 220, after: 100 }, keepNext: true, outlineLevel: 1 } },
      ],
    },
    numbering: {
      config: [
        { reference: 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 300 } } } }] },
        { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 260 } } } }] },
      ],
    },
    sections: [
      {
        properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1296, bottom: 1296, left: 1296, right: 1296 } } },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  text(`${report.projectName} SEO audit  ·  page `, { size: 16, color: C.mute }),
                  new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: C.mute }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
