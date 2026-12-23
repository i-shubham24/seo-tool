import { z } from 'zod';
import { fetchWithRetry } from '../http.js';

/**
 * Self-hosted LanguageTool (docker service `languagetool`, LGPL server, no API costs):
 * grammar, spelling and style checks for drafts before they are published.
 */
const MatchSchema = z
  .object({
    message: z.string(),
    shortMessage: z.string().optional().default(''),
    offset: z.number().int(),
    length: z.number().int(),
    replacements: z.array(z.object({ value: z.string() })).default([]),
    context: z.object({ text: z.string(), offset: z.number().int(), length: z.number().int() }),
    rule: z
      .object({
        id: z.string(),
        description: z.string().optional(),
        issueType: z.string().optional(),
        category: z.object({ id: z.string().optional(), name: z.string().optional() }).optional(),
      })
      .passthrough(),
  })
  .passthrough();

const CheckResponseSchema = z.object({ matches: z.array(MatchSchema).default([]) });

export interface GrammarIssue {
  message: string;
  category: string;
  /** spelling | grammar | style | typography | other */
  kind: string;
  context: string;
  highlightOffset: number;
  highlightLength: number;
  suggestions: string[];
  offset: number;
  length: number;
}

export const MAX_LANGUAGETOOL_CHARS = 20_000;

export function languageToolUrl(): string | null {
  const url = (process.env.LANGUAGETOOL_URL ?? '').trim().replace(/\/$/, '');
  return url || null;
}

/** en-AU / en-US / en-GB from a project country, so spelling (colour/color) is right. */
export function languageVariant(language: string, country: string): string {
  const lang = language.toLowerCase().slice(0, 2);
  if (lang !== 'en') return lang;
  const c = country.toUpperCase();
  if (c === 'AU' || c === 'NZ') return 'en-AU';
  if (c === 'GB' || c === 'UK' || c === 'IE') return 'en-GB';
  if (c === 'CA') return 'en-CA';
  if (c === 'ZA') return 'en-ZA';
  return 'en-US';
}

export async function checkGrammar(text: string, language: string): Promise<GrammarIssue[]> {
  const body = text.slice(0, MAX_LANGUAGETOOL_CHARS);
  if (!body.trim()) return [];
  if (process.env.MOCK_SIDECARS === 'true') {
    const i = body.toLowerCase().indexOf('teh');
    return i >= 0
      ? [{ message: 'Possible spelling mistake found.', category: 'Possible Typo', kind: 'spelling', context: body.slice(Math.max(0, i - 20), i + 23), highlightOffset: Math.min(20, i), highlightLength: 3, suggestions: ['the'], offset: i, length: 3 }]
      : [];
  }
  const base = languageToolUrl();
  if (!base) throw new Error('LANGUAGETOOL_URL is not set');
  const res = await fetchWithRetry(
    `${base}/v2/check`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ text: body, language }).toString(),
    },
    { timeoutMs: 30_000, maxRetries: 1 }
  );
  return CheckResponseSchema.parse(await res.json()).matches.map((m) => {
    const issue = (m.rule.issueType ?? '').toLowerCase();
    const kind = issue === 'misspelling' ? 'spelling' : issue === 'grammar' ? 'grammar' : issue === 'style' || issue === 'locale-violation' ? 'style' : issue === 'typographical' ? 'typography' : 'other';
    return {
      message: m.message,
      category: m.rule.category?.name ?? m.rule.description ?? 'Other',
      kind,
      context: m.context.text,
      highlightOffset: m.context.offset,
      highlightLength: m.context.length,
      suggestions: m.replacements.slice(0, 4).map((r) => r.value),
      offset: m.offset,
      length: m.length,
    };
  });
}
