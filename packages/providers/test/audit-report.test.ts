import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_REPORT_FORBIDDEN_TERMS,
  assertClientSafeAuditCopy,
  buildAuditReportDocx,
  buildAuditReportHtml,
  effectiveAuditSeverity,
  findInternalToolLeaks,
  InternalToolLeakError,
  normalizeAuditFixes,
  sanitizeAuditReportCopy,
  splitCountedTitle,
  type ClientAuditReport,
  type StoredAuditIssueRow,
} from '../src/audit/index.js';

/** Minimal ZIP reader (central directory) to pull word/document.xml text out of a .docx. */
function docxText(buf: Buffer): string {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const entries = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < entries; i++) {
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    if (name === 'word/document.xml') {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const data = buf.subarray(localOff + 30 + lNameLen + lExtraLen, localOff + 30 + lNameLen + lExtraLen + compSize);
      const xml = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
      return xml.replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('word/document.xml not found');
}

const SITE = 'https://www.aurextruckparts.com.au';
const pages = (n: number, prefix = '/product/p') => Array.from({ length: n }, (_, i) => `${SITE}${prefix}${i + 1}`);

function rows(
  ruleId: string,
  urls: string[],
  o: Partial<StoredAuditIssueRow> & { affectedPagesCount?: number; evidence?: (url: string) => unknown[] } = {}
): StoredAuditIssueRow[] {
  return urls.map((url) => ({
    ruleId,
    severity: o.severity ?? 'warning',
    category: o.category ?? 'performance',
    url,
    title: o.title ?? ruleId,
    description: o.description ?? null,
    recommendation: o.recommendation ?? null,
    metadata: {
      affectedPagesCount: o.affectedPagesCount ?? urls.length,
      ...(o.evidence ? { evidence: o.evidence(url), perPageCount: (o.evidence(url) as unknown[]).length } : {}),
    },
  }));
}

/** Mirrors the stored Aurex run: raw crawler titles verbatim, URL samples capped at 50. */
const AUREX_ROWS: StoredAuditIssueRow[] = [
  ...rows('schema/json-ld-valid#json-ld-valid', pages(17, '/guides/g'), {
    severity: 'critical',
    category: 'structured_data',
    title: 'Schema.org validation errors detected',
    recommendation:
      "JSON-LD structured data helps search engines understand your content. Use squirrelscan's built-in schema validator to expose the exact missing property path before verifying on Google's Rich Results Test. See https://docs.squirrelscan.com/guides/entity-map/fixing for details.",
    evidence: (url) =>
      Number(url.slice(-1)) % 2
        ? [{ label: 'Article missing author.name', id: 'Article:author.name', path: 'author.name' }, { label: 'Article missing publisher.name', id: 'Article:publisher.name', path: 'publisher.name' }]
        : [{ label: 'Product missing offers', id: 'Product:offers', path: 'offers' }],
  }),
  ...rows('schema/entity-identity#entity-identity', pages(5, '/'), {
    severity: 'critical',
    category: 'structured_data',
    title: '1 entity is declared on several pages with no @id',
  }),
  ...rows('perf/lazy-above-fold#lazy-above-fold', pages(50), {
    affectedPagesCount: 71,
    title: '1 above-fold image(s) with lazy loading',
  }),
  ...rows('security/sri#sri', pages(50), { affectedPagesCount: 100, category: 'security', title: '1 cross-origin resource(s) without Subresource Integrity' }),
  ...rows('images/dimensions#image-dimensions', pages(50), { affectedPagesCount: 71, category: 'images_and_media', title: '1 image(s) missing width/height (causes CLS)' }),
  ...rows('a11y/link-text#link-text-generic', pages(50), { affectedPagesCount: 74, category: 'accessibility', title: '1 link(s) with generic text' }),
  ...rows('content/keyword-stuffing#keyword-stuffing', pages(50), { affectedPagesCount: 86, category: 'content', title: '1 to 9 word(s) may be overused' }),
  ...rows('ax/token-weight#token-weight-ratio', pages(50), { affectedPagesCount: 86, category: 'agent_experience', title: 'Visible text is under 15% of the page HTML' }),
  ...rows('schema/rating-scope#rating-visible', [`${SITE}/product/brake-kit`], {
    category: 'structured_data',
    title: 'AggregateRating 5 from 1 reviews on Product is not visible anywhere on this product page',
  }),
  ...rows('schema/entity-publisher-mismatch#entity-publisher-mismatch', [`${SITE}/`], {
    category: 'structured_data',
    affectedPagesCount: 0,
    title: '13 publisher references disagree with the other 100',
  }),
  ...rows('eeat/privacy-policy#privacy-linked', [`${SITE}/privacy`], {
    category: 'trust',
    affectedPagesCount: 0,
    title: 'Privacy policy only linked from 0% of pages',
  }),
  ...rows('url/length#url-length', pages(26, '/product/very-long-slug-'), { severity: 'info', category: 'on_page_seo', title: 'URL is 101 to 115 characters (over 100)' }),
  ...rows('ax/agents-md#agents-md-present', [`${SITE}/`], { severity: 'warning', category: 'agent_experience', title: 'No AGENTS.md found' }),
  ...rows('ax/markdown-response#markdown-response', [`${SITE}/`], { severity: 'warning', category: 'agent_experience', title: 'No Markdown response' }),
  ...rows('content/word-count#word-count', [`${SITE}/privacy`, `${SITE}/terms`], { category: 'content', title: 'Thin content: 61 to 298 words (min 300)' }),
];

const fixes = normalizeAuditFixes(AUREX_ROWS);
const byRule = (id: string) => {
  const f = fixes.find((x) => x.ruleId === id);
  if (!f) throw new Error(`missing ${id}`);
  return f;
};

describe('sanitizeAuditReportCopy (white-label scrubbing)', () => {
  it('rewrites the crawler validator advice and removes internal docs URLs', () => {
    const out = sanitizeAuditReportCopy(
      "Use squirrelscan's built-in schema validator to expose the exact missing property path before verifying. See https://docs.squirrelscan.com/guides/entity-map/fixing for details."
    );
    expect(out).toContain("Google's Rich Results Test and the Schema Markup Validator");
    expect(out).not.toMatch(/squirrel|docs\.squirrelscan/i);
  });

  it('rewrites the scope footer and every internal tool name', () => {
    expect(sanitizeAuditReportCopy('Crawled with SquirrelScan 21 December 2026: 100 pages')).toBe(
      'Automated technical crawl completed on 21 December 2026: 100 pages'
    );
    const out = sanitizeAuditReportCopy('Fetched by Crawl4AI and OpenSERP, priced by DataForSEO, stored in PostgreSQL via BullMQ, run by squirrel.');
    expect(findInternalToolLeaks(out)).toEqual([]);
  });

  it('leak check catches raw tool names and the export gate throws', () => {
    expect(findInternalToolLeaks('Run squirrel audit')).toContain('squirrel');
    expect(() => assertClientSafeAuditCopy('powered by SquirrelScan')).toThrow(InternalToolLeakError);
  });
});

describe('severity and priority overrides', () => {
  it('promotes invisible AggregateRating to critical while keeping the raw value', () => {
    const f = byRule('schema/rating-scope#rating-visible');
    expect(f.severity).toBe('critical');
    expect(f.rawSeverity).toBe('warning');
    expect(f.guidance).toMatch(/manual action/);
    expect(fixes.findIndex((x) => x.ruleId === f.ruleId)).toBeLessThan(fixes.findIndex((x) => x.severity === 'warning'));
    expect(effectiveAuditSeverity('schema/rating-scope#rating-visible', 'warning')).toBe('critical');
  });

  it('keeps advisory heuristics as Info and adds the 301 note to url/length', () => {
    expect(byRule('ax/agents-md#agents-md-present').severity).toBe('info');
    expect(byRule('ax/markdown-response#markdown-response').severity).toBe('info');
    const url = byRule('url/length#url-length');
    expect(url.severity).toBe('info');
    expect(url.guidance).toMatch(/301 redirect/);
  });

  it('adds product-template guidance to keyword stuffing and token weight', () => {
    expect(byRule('content/keyword-stuffing#keyword-stuffing').guidance).toMatch(/SKU specifications/);
    expect(byRule('ax/token-weight#token-weight-ratio').guidance).toMatch(/Tailwind/);
  });
});

describe('grouped phrasing and Scope', () => {
  it('normalizes "1 ... (s)" titles across 71 pages to (1 per page) with Scope = Template', () => {
    const f = byRule('perf/lazy-above-fold#lazy-above-fold');
    expect(f.title).toBe('Above-fold image with lazy loading (1 per page)');
    expect(f.scope).toBe('Template');
    expect(f.affectedPages).toBe(71);
    expect(byRule('security/sri#sri').title).toBe('Cross-origin resource missing Subresource Integrity (1 per page)');
    expect(byRule('images/dimensions#image-dimensions').title).toBe('Image missing explicit width/height attributes (1 per page)');
    expect(byRule('a11y/link-text#link-text-generic').title).toBe('Link with generic anchor text (1 per page)');
  });

  it('shows ranges instead of "(s)" counts', () => {
    expect(byRule('content/keyword-stuffing#keyword-stuffing').title).toBe('Words that may be overused (1-9 per page)');
    expect(splitCountedTitle('1 to 3 image(s) without alt')).toEqual({ range: '1-3', phrase: 'image without alt' });
  });

  it('classifies template, sitewide and page-specific rules', () => {
    expect(byRule('security/sri#sri').scope).toBe('Sitewide');
    expect(byRule('eeat/privacy-policy#privacy-linked').scope).toBe('Sitewide');
    expect(byRule('content/word-count#word-count').scope).toBe('Page-specific');
    expect(byRule('schema/rating-scope#rating-visible').scope).toBe('Page-specific');
  });

  it('clarifies publisher schema references vs pages', () => {
    const f = byRule('schema/entity-publisher-mismatch#entity-publisher-mismatch');
    expect(f.title).toBe(
      'Publisher schema mismatch: 13 article/guide publisher references disagree with 100 sitewide references (multiple schema nodes per page)'
    );
    expect(f.description).toMatch(/schema nodes\), not pages/);
  });

  it('clarifies an existing-but-unlinked privacy policy', () => {
    expect(byRule('eeat/privacy-policy#privacy-linked').title).toBe(
      'Privacy policy exists (/privacy) but is not linked in the static footer (0% of crawled pages)'
    );
  });
});

describe('diagnostic evidence', () => {
  it('groups affected pages by distinct error with counts (top 5)', () => {
    const f = byRule('schema/json-ld-valid#json-ld-valid');
    expect(f.evidence.map((e) => e.label)).toEqual([
      'Article missing author.name',
      'Article missing publisher.name',
      'Product missing offers',
    ]);
    expect(f.evidence[0]!.pages).toBe(9);
    expect(f.evidence[2]!.pages).toBe(8);
    expect(f.recommendation).not.toMatch(/squirrel/i);
  });
});

describe('full client exports', () => {
  const report: ClientAuditReport = {
    projectName: 'Aurex Truck Parts',
    domain: 'aurextruckparts.com.au',
    crawlDate: '2026-12-21T07:04:23Z',
    pagesAudited: 100,
    healthScore: 79,
    aiReadinessScore: 42,
    hasLlmsTxt: true,
    categoryScores: { commerce: 44, security: 70 },
    fixes,
  };

  it('DOCX contains evidence, Scope column and zero internal tool strings', async () => {
    const text = docxText(await buildAuditReportDocx(report));
    for (const term of AUDIT_REPORT_FORBIDDEN_TERMS) expect(text.toLowerCase()).not.toContain(term);
    expect(text).toContain('Scope');
    expect(text).toContain('Errors found:');
    expect(text).toContain('Article missing author.name');
    expect(text).toContain('Automated technical crawl completed on 21 December 2026: 100 pages audited');
    expect(text).toContain('Above-fold image with lazy loading (1 per page)');
  });

  it('HTML (PDF source) is equally clean', () => {
    const html = buildAuditReportHtml(report).toLowerCase();
    for (const term of AUDIT_REPORT_FORBIDDEN_TERMS) expect(html).not.toContain(term);
    expect(html).toContain('info / optional');
  });
});

describe('review polish', () => {
  const extra = normalizeAuditFixes([
    ...rows('schema/entity-identity#entity-identity', pages(5, '/'), { title: '1 entity is declared on several pages with no @id', severity: 'critical' }),
    ...rows('social/og-image-size#og-image-format', pages(11), { title: 'og:image uses SVG, which social preview clients may not render' }),
    ...rows('content/article-links#external-links', pages(13, '/guides/g'), { title: 'Short article has 0 external links (min 1)' }),
    ...rows('schema/rating-scope#rating-visible', [`${SITE}/product/x`], {
      title: 'AggregateRating 5 from 1 reviews on Product is not visible anywhere on this product page, a rating readers cannot see is a policy violation',
    }),
  ]);
  const t = (id: string) => extra.find((f) => f.ruleId === id)!.title;
  it('does not invent per-page counts where the number counts something else', () => {
    expect(t('schema/entity-identity#entity-identity')).toBe('Entity declared on several pages without a stable @id');
    expect(t('content/article-links#external-links')).toBe('Article with too few external source links');
  });
  it('keeps technical tokens lower-case and shortens the rating title', () => {
    expect(t('social/og-image-size#og-image-format')).toMatch(/^og:image/);
    expect(t('schema/rating-scope#rating-visible')).toBe('Product AggregateRating (5 from 1 review) is in the markup but not visible on the page');
  });
  it('keeps the space before file extensions', () => {
    expect(sanitizeAuditReportCopy('publishing a .md variant so agents get clean content')).toBe('publishing a .md variant so agents get clean content');
  });
});

describe('crawler-mechanics sentences', () => {
  it('drops crawler configuration sentences but keeps the client guidance', () => {
    const out = sanitizeAuditReportCopy(
      'Link it from your footer on every page. A concrete path in `paths` that the crawl did not reach is requested once after the crawl (robots.txt and the per-host limits apply), so a policy nothing links to is found; the finding says which paths were probed. A policy your pages link to but the crawl did not fetch is reported as linked but not crawled rather than missing; crawl it to have it checked.'
    );
    expect(out).toBe('Link it from your footer on every page.');
  });
});

describe('self-referential crawler sentences', () => {
  it('drops sentences explaining how the crawler decides things', () => {
    const out = sanitizeAuditReportCopy(
      'Use descriptive anchor text such as "Shop trailer hinges". A <style> rule squirrel can decide counts too. One a style may hide but squirrel cannot settle is reported as unconfirmed.'
    );
    expect(out).toBe('Use descriptive anchor text such as "Shop trailer hinges".');
  });
});
