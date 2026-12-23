import { sanitizeAuditReportCopy } from './report-copy.js';
import type { AuditIssueEvidence } from './squirrelscan.js';

/**
 * Audit Issue Normalizer: turns stored per-page crawler rows (kept raw in the database)
 * into client-ready grouped fixes. All client wording, severity overrides and scope
 * classification live here so DOCX, HTML/PDF and the portal stay consistent.
 */

export type AuditSeverityLevel = 'critical' | 'warning' | 'info';
export type FixScope = 'Template' | 'Sitewide' | 'Page-specific';

export interface StoredAuditIssueRow {
  ruleId: string;
  severity: string;
  category: string;
  url: string;
  title: string;
  description: string | null;
  recommendation: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface EvidenceGroup {
  label: string;
  pages: number;
  example?: string;
}

export interface ClientAuditFix {
  ruleId: string;
  severity: AuditSeverityLevel;
  /** Severity the crawler reported, when an override changed it. */
  rawSeverity?: AuditSeverityLevel;
  scope: FixScope;
  category: string;
  title: string;
  description: string;
  recommendation: string;
  /** Extra action guidance (e.g. "don't rename indexed URLs without 301s"). */
  guidance?: string;
  affectedPages: number;
  /** "1 per page" / "1-3 per page" when the crawler counted items per page. */
  perPage?: string;
  urls: string[];
  /** Top distinct diagnostic errors with how many pages show each. */
  evidence: EvidenceGroup[];
}

interface RulePolicy {
  severity?: AuditSeverityLevel;
  scope?: FixScope;
  /** Clean grouped noun phrase used when a rule spans several pages. */
  title?: string;
  guidance?: string;
  /** The crawler's leading number counts something other than items per page. */
  noPerPage?: boolean;
}

const PRODUCT_TEMPLATE_NOTE =
  'On product and e-commerce templates, fix this in the shared template. Do not rewrite or remove genuine SKU specifications, part numbers or measurements, and do not strip framework utility classes (for example Tailwind) by hand to game the ratio.';

/** Keyed by rule id prefix ("family/rule"), optionally "family/rule#check" for a single check. */
export const AUDIT_RULE_POLICY: Record<string, RulePolicy> = {
  // ---- Severity promotions (real search risk first)
  'schema/rating-scope#rating-visible': {
    severity: 'critical',
    scope: 'Page-specific',
    guidance:
      'Google treats review markup that readers cannot see as a structured-data policy violation, which can trigger a manual action. Show the rating on the page or remove the AggregateRating markup.',
  },
  // ---- Advisory heuristics kept as Info / Optional
  'ax/agents-md#agents-md-present': { severity: 'info', scope: 'Sitewide' },
  'ax/markdown-response#markdown-response': { severity: 'info', scope: 'Sitewide' },
  'url/length#url-length': {
    severity: 'info',
    scope: 'Page-specific',
    guidance:
      'Do not rename live, indexed URLs just to shorten them. If a URL must change, add a permanent 301 redirect from the old address and update internal links; otherwise apply shorter slugs to new pages only.',
  },
  // ---- Template / sitewide rules (one shared code change fixes every listed page)
  'ax/commerce-readiness': { scope: 'Template', title: 'Product Offer markup missing fields shopping agents need' },
  'perf/lazy-above-fold': { scope: 'Template', title: 'Above-fold image with lazy loading' },
  'images/dimensions': { scope: 'Template', title: 'Image missing explicit width/height attributes' },
  'a11y/link-text': { scope: 'Template', title: 'Link with generic anchor text' },
  'security/sri': { scope: 'Sitewide', title: 'Cross-origin resource missing Subresource Integrity' },
  'perf/critical-request-chains': { scope: 'Sitewide', title: 'Render-blocking resource in the static HTML head' },
  'schema/entity-local-business-per-page': { scope: 'Sitewide' },
  'schema/entity-identity': { scope: 'Sitewide', title: 'Entity declared on several pages without a stable @id', noPerPage: true },
  'schema/entity-publisher-mismatch': { scope: 'Sitewide' },
  'eeat/privacy-policy': { scope: 'Sitewide' },
  'security/csp': { scope: 'Sitewide' },
  'perf/content-in-js-bundle': { scope: 'Sitewide', title: 'JavaScript bundle carries the text of several pages' },
  'perf/lcp-fetchpriority': { scope: 'Template' },
  'perf/lcp-hints': { scope: 'Template' },
  'perf/dom-size': { scope: 'Template' },
  'social/og-image-size': { scope: 'Sitewide' },
  'i18n/locale-mixing': { scope: 'Template' },
  'content/keyword-stuffing': {
    scope: 'Template',
    title: 'Words that may be overused',
    guidance: PRODUCT_TEMPLATE_NOTE,
  },
  'ax/token-weight': { scope: 'Template', guidance: PRODUCT_TEMPLATE_NOTE },
  // ---- Editorial / individual URL rules
  'content/word-count': { scope: 'Page-specific' },
  'a11y/th-has-data-cells': { scope: 'Page-specific', title: 'Table header (<th>) without associated data cells' },
  'a11y/image-redundant-alt': { scope: 'Page-specific', title: 'Image with redundant alt text' },
  'a11y/identical-links-same-purpose': { scope: 'Page-specific', title: 'Identical link text pointing to different destinations' },
  'content/article-links': { scope: 'Page-specific', title: 'Article with too few external source links', noPerPage: true },
  'content/date-agreement': { scope: 'Page-specific' },
};

function policyFor(ruleId: string): RulePolicy {
  const base = ruleId.split('#')[0] ?? ruleId;
  return { ...(AUDIT_RULE_POLICY[base] ?? {}), ...(AUDIT_RULE_POLICY[ruleId] ?? {}) };
}

const SEVERITY_ORDER: Record<AuditSeverityLevel, number> = { critical: 0, warning: 1, info: 2 };
const SCOPE_ORDER: Record<FixScope, number> = { Sitewide: 0, Template: 1, 'Page-specific': 2 };

function toSeverity(raw: string): AuditSeverityLevel {
  return raw === 'critical' || raw === 'warning' ? raw : 'info';
}

function capitalize(s: string): string {
  // Leave technical tokens alone: og:image, twitter:image, <th>, @id
  if (/^[a-z]+:/.test(s) || /^[<@]/.test(s)) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "1 above-fold image(s) with lazy loading" -> { range: "1", phrase: "above-fold image with lazy loading" } */
export function splitCountedTitle(title: string): { range: string | null; phrase: string } {
  const m = title.match(/^\s*(\d+)(?:\s*(?:to|-|–)\s*(\d+))?\s+(.+)$/);
  const clean = (t: string) => t.replace(/\((?:e?s)\)/g, '').replace(/\s{2,}/g, ' ').trim();
  if (!m) return { range: null, phrase: clean(title) };
  const [, a, b, rest] = m;
  return { range: b && b !== a ? `${a}-${b}` : (a ?? null), phrase: clean(rest ?? '') };
}

/** Rule-specific clarifications for ambiguous crawler phrasing. */
function specialTitle(
  ruleId: string,
  rawTitle: string,
  ctx: { crawledUrls: Set<string> }
): { title: string; description?: string } | null {
  if (ruleId.startsWith('schema/entity-publisher-mismatch')) {
    const m = rawTitle.match(/(\d+)\s+publisher references? disagrees?\s+with\s+the\s+other\s+(\d+)/i);
    if (m) {
      return {
        title: `Publisher schema mismatch: ${m[1]} article/guide publisher references disagree with ${m[2]} sitewide references (multiple schema nodes per page)`,
        description:
          'These counts are JSON-LD publisher references (schema nodes), not pages. Article and guide markup names a different publisher than the Organization declared on the rest of the site. Point every publisher at the same Organization @id.',
      };
    }
  }
  if (ruleId.startsWith('schema/rating-scope')) {
    const m = rawTitle.match(/AggregateRating\s+([\d.]+)\s+from\s+(\d+)\s+reviews?\s+on\s+(\w+)/i);
    if (m) {
      return {
        title: `${m[3]} AggregateRating (${m[1]} from ${m[2]} review${m[2] === '1' ? '' : 's'}) is in the markup but not visible on the page`,
        description:
          'The page declares review ratings in structured data that readers cannot see. Google treats this as a structured-data policy violation, which risks a manual action, not just a lost rich result.',
      };
    }
  }
  if (ruleId.startsWith('eeat/privacy-policy')) {
    const m = rawTitle.match(/only linked from\s+(\d+)%/i);
    const pct = m ? `${m[1]}%` : '0%';
    const policyUrl = [...ctx.crawledUrls].find((u) => /\/privacy(?:-policy)?\/?$/i.test(u));
    if (policyUrl) {
      const path = new URL(policyUrl).pathname;
      return {
        title: `Privacy policy exists (${path}) but is not linked in the static footer (${pct} of crawled pages)`,
        description: `The page ${path} was found through the sitemap, but no crawled page links to it. Add it to the sitewide footer so visitors and search engines can reach it.`,
      };
    }
    return { title: `Privacy policy is linked from only ${pct} of crawled pages` };
  }
  return null;
}

function numberOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/**
 * Groups stored per-page rows by rule and returns client-ready fixes, ordered by
 * severity, then scope (sitewide wins first), then reach.
 */
export function normalizeAuditFixes(
  rows: StoredAuditIssueRow[],
  opts: { maxUrls?: number; maxEvidence?: number } = {}
): ClientAuditFix[] {
  const maxUrls = opts.maxUrls ?? 200;
  const maxEvidence = opts.maxEvidence ?? 5;
  const crawledUrls = new Set(rows.map((r) => r.url));
  const byRule = new Map<string, StoredAuditIssueRow[]>();
  for (const r of rows) {
    const list = byRule.get(r.ruleId) ?? [];
    list.push(r);
    byRule.set(r.ruleId, list);
  }

  const fixes: ClientAuditFix[] = [];
  for (const [ruleId, group] of byRule) {
    const policy = policyFor(ruleId);
    const rawSeverity = group
      .map((g) => toSeverity(g.severity))
      .sort((a, b) => SEVERITY_ORDER[a] - SEVERITY_ORDER[b])[0]!;
    const severity = policy.severity ?? rawSeverity;
    const urls = [...new Set(group.map((g) => g.url))];
    const reported = Math.max(0, ...group.map((g) => numberOr(g.metadata?.affectedPagesCount, 0)));
    const affectedPages = Math.max(urls.length, reported);

    // Per-page counts from evidence when available, else from the crawler's "1 to 3 ..." phrasing.
    const perPageCounts = group
      .map((g) => numberOr(g.metadata?.perPageCount, NaN))
      .filter((n) => Number.isFinite(n) && n > 0);
    const rawTitle = group[0]!.title;
    const counted = splitCountedTitle(rawTitle);
    let perPage: string | undefined;
    if (perPageCounts.length > 0) {
      const lo = Math.min(...perPageCounts);
      const hi = Math.max(...perPageCounts);
      perPage = lo === hi ? `${lo} per page` : `${lo}-${hi} per page`;
    } else if (counted.range && affectedPages > 1 && !policy.noPerPage) {
      perPage = `${counted.range} per page`;
    }

    const special = specialTitle(ruleId, rawTitle, { crawledUrls });
    let title: string;
    if (special) {
      title = special.title;
    } else if (affectedPages > 1 && policy.noPerPage && policy.title) {
      title = policy.title;
    } else if (affectedPages > 1 && (counted.range || /\(e?s\)/.test(rawTitle))) {
      title = `${capitalize(policy.title ?? counted.phrase)}${perPage && !policy.noPerPage ? ` (${perPage})` : ''}`;
    } else {
      title = capitalize(counted.range && affectedPages <= 1 ? `${counted.range} ${counted.phrase}` : counted.phrase);
    }

    // Evidence: group by distinct error label, count distinct pages.
    const evidenceMap = new Map<string, { pages: Set<string>; example?: string }>();
    for (const g of group) {
      const ev = (g.metadata?.evidence ?? []) as AuditIssueEvidence[];
      for (const e of Array.isArray(ev) ? ev : []) {
        const label = sanitizeAuditReportCopy(e.path && !e.label.includes(e.path) ? `${e.label} (${e.path})` : e.label);
        if (!label) continue;
        const entry = evidenceMap.get(label) ?? { pages: new Set<string>(), example: e.id };
        entry.pages.add(g.url);
        evidenceMap.set(label, entry);
      }
    }
    const evidence = [...evidenceMap.entries()]
      .map(([label, v]) => ({ label, pages: v.pages.size, ...(v.example ? { example: sanitizeAuditReportCopy(v.example) } : {}) }))
      .sort((a, b) => b.pages - a.pages || a.label.localeCompare(b.label))
      .slice(0, maxEvidence);

    const description = sanitizeAuditReportCopy(
      special?.description ?? group.find((g) => g.description)?.description ?? ''
    );
    fixes.push({
      ruleId,
      severity,
      ...(policy.severity && policy.severity !== rawSeverity ? { rawSeverity } : {}),
      scope: policy.scope ?? (affectedPages >= 10 ? 'Template' : 'Page-specific'),
      category: group[0]!.category,
      title: sanitizeAuditReportCopy(title),
      description,
      recommendation: sanitizeAuditReportCopy(group.find((g) => g.recommendation)?.recommendation ?? ''),
      ...(policy.guidance ? { guidance: sanitizeAuditReportCopy(policy.guidance) } : {}),
      affectedPages,
      ...(perPage ? { perPage } : {}),
      urls: urls.sort().slice(0, maxUrls),
      evidence,
    });
  }

  return fixes.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope] ||
      b.affectedPages - a.affectedPages ||
      a.title.localeCompare(b.title)
  );
}

export const SEVERITY_ACTION: Record<AuditSeverityLevel, string> = {
  critical: 'Fix this week',
  warning: 'Fix this month',
  info: 'Info / Optional',
};

export interface ClientAuditReport {
  projectName: string;
  domain: string;
  crawlDate: string;
  pagesAudited: number;
  healthScore: number | null;
  aiReadinessScore: number | null;
  hasLlmsTxt: boolean | null;
  categoryScores: Record<string, number>;
  fixes: ClientAuditFix[];
}

/** Display severity for one stored row after rule overrides (raw value stays in the DB). */
export function effectiveAuditSeverity(ruleId: string, rawSeverity: string): AuditSeverityLevel {
  return policyFor(ruleId).severity ?? toSeverity(rawSeverity);
}
