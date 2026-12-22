/**
 * White-label copy hygiene for every client-facing audit surface (DOCX, HTML/PDF,
 * client portal). Internal engine names, vendor names and their docs URLs must never
 * reach a client: they are rewritten to neutral wording, then a leak check runs on the
 * final rendered text so nothing slips through silently.
 */

/** Lower-case substrings that must never appear in client-facing audit output. */
export const AUDIT_REPORT_FORBIDDEN_TERMS = [
  'squirrelscan',
  'squirrel',
  'crawl4ai',
  'openserp',
  'dataforseo',
  'serper',
  'postgresql',
  'postgres',
  'bullmq',
] as const;

/** Specific crawler phrasings rewritten to client-appropriate guidance (order matters). */
const PHRASE_REWRITES: Array<[RegExp, string]> = [
  [
    /use\s+squirrel(?:scan)?['’]?s?\s+built[- ]in\s+schema\s+validator[^.]*\.?/gi,
    "Validate the JSON-LD payload with Google's Rich Results Test and the Schema Markup Validator (validator.schema.org) to locate the exact missing property path.",
  ],
  [
    /crawled\s+with\s+squirrel(?:scan)?\b(?:\s+on)?/gi,
    'Automated technical crawl completed on',
  ],
  [/\bsquirrel(?:scan)?\s+(?:audit|crawl|scan)\b/gi, 'automated audit'],
  [/\b(?:the\s+)?squirrel(?:scan)?\s+cli\b/gi, 'the audit crawler'],
];

/** Sentences or parentheticals that only point at internal docs are removed entirely. */
const INTERNAL_URL = /https?:\/\/(?:[a-z0-9-]+\.)*(?:squirrelscan\.com|crawl4ai\.com|dataforseo\.com|serper\.dev)[^\s)\]]*/gi;

const WORD_REWRITES: Array<[RegExp, string]> = [
  [/\bsquirrel\s*scan['’]s\b/gi, "the audit crawler's"],
  [/\bsquirrel\s*scan\b/gi, 'the audit crawler'],
  [/\bsquirrel['’]s\b/gi, "the audit crawler's"],
  [/\bsquirrel\b/gi, 'the audit crawler'],
  [/\bcrawl4ai\b/gi, 'the page renderer'],
  [/\bopenserp\b/gi, 'live search results'],
  [/\bdataforseo\b/gi, 'the search data provider'],
  [/\bserper(?:\.dev)?\b/gi, 'the search data provider'],
  [/\bpostgres(?:ql)?\b/gi, 'the database'],
  [/\bbullmq\b/gi, 'background processing'],
];

/**
 * Rewrites or strips every internal tool reference in client-facing copy.
 * Idempotent and safe on already-clean text.
 */
export function sanitizeAuditReportCopy(text: string | null | undefined): string {
  if (!text) return '';
  let out = text;
  for (const [re, replacement] of PHRASE_REWRITES) out = out.replace(re, replacement);

  // "See https://docs.squirrelscan.com/..." / "(docs: https://...)" / bare internal URLs
  out = out
    .replace(new RegExp(`\\(\\s*(?:see|docs?|more|reference)?:?\\s*${INTERNAL_URL.source}\\s*\\)`, 'gi'), '')
    .replace(new RegExp(`(?:^|(?<=[.!?]\\s))(?:see|read|docs?|more info|reference)[^.!?]*?${INTERNAL_URL.source}[^.!?]*[.!?]?`, 'gi'), '')
    .replace(new RegExp(`(?:see|docs?:?)\\s+${INTERNAL_URL.source}`, 'gi'), '')
    .replace(INTERNAL_URL, '');

  for (const [re, replacement] of WORD_REWRITES) out = out.replace(re, replacement);

  // Sentences that describe the crawler's own configuration or internals, not the client's site.
  out = out.replace(
    /[^.!?]*(?:`paths`|per-host limits|the finding says|crawl it to have it checked|have it checked|rules cache|--[a-z][a-z-]+|the audit crawler(?:'s)? (?:can|cannot|can't|will|does|decides?|reports?|counts?|treats?)|\b(?:is|are) (?:not |still )?reported\b|\bare not read\b)[^.!?]*[.!?]/gi,
    ''
  );

  return out
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([.,;:!?])(?=\s|$)/g, '$1')
    .replace(/([.!?])\s*\1+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Returns every forbidden internal term found in the text (empty array = clean). */
export function findInternalToolLeaks(text: string): string[] {
  const lower = text.toLowerCase();
  return AUDIT_REPORT_FORBIDDEN_TERMS.filter((t) => lower.includes(t));
}

export class InternalToolLeakError extends Error {
  constructor(public readonly terms: string[]) {
    super(`Client audit export blocked: internal tool references found (${terms.join(', ')})`);
    this.name = 'InternalToolLeakError';
  }
}

/** Final gate before an export is saved or downloaded. Throws on any leak. */
export function assertClientSafeAuditCopy(renderedText: string): void {
  const leaks = findInternalToolLeaks(renderedText);
  if (leaks.length > 0) throw new InternalToolLeakError(leaks);
}
