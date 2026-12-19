import { z } from 'zod';
import { fetchOnPageSnapshot, type OnPageSnapshot } from './onpage-compare.js';

export const DriftFindingSchema = z.object({
  field: z.string(),
  severity: z.enum(['critical', 'warning', 'info']),
  message: z.string(),
  baselineValue: z.string().nullable(),
  currentValue: z.string().nullable(),
});

export type DriftFinding = z.infer<typeof DriftFindingSchema>;

export const SeoContractSchema = z.object({
  url: z.string(),
  httpStatus: z.number().int(),
  title: z.string().nullable(),
  metaDescription: z.string().nullable(),
  canonicalUrl: z.string().nullable(),
  robotsMeta: z.string().nullable(),
  h1Texts: z.array(z.string()),
  jsonLdTypes: z.array(z.string()),
  wordCount: z.number().int(),
});

export type SeoContract = z.infer<typeof SeoContractSchema>;

export function toSeoContract(snapshot: OnPageSnapshot): SeoContract {
  return SeoContractSchema.parse({
    url: snapshot.url,
    httpStatus: snapshot.httpStatus,
    title: snapshot.title,
    metaDescription: snapshot.metaDescription,
    canonicalUrl: snapshot.canonicalUrl,
    robotsMeta: snapshot.robotsMeta,
    h1Texts: snapshot.h1Texts.slice(0, 5),
    jsonLdTypes: [...snapshot.jsonLdTypes].sort(),
    wordCount: snapshot.wordCount,
  });
}

/**
 * Pure SEO contract regression comparator (inspired by dancolta/seo-drift-monitor).
 * Flags accidental noindex, HTTP status regressions, dropped JSON-LD schemas,
 * canonical changes, missing titles/H1s, and large content drops.
 */
export function diffSeoContracts(
  baseline: SeoContract,
  current: SeoContract
): DriftFinding[] {
  const findings: DriftFinding[] = [];

  if (baseline.httpStatus >= 200 && baseline.httpStatus < 300 && current.httpStatus >= 400) {
    findings.push({
      field: 'httpStatus',
      severity: 'critical',
      message: `Page status regressed from ${baseline.httpStatus} to ${current.httpStatus}.`,
      baselineValue: String(baseline.httpStatus),
      currentValue: String(current.httpStatus),
    });
  }

  const baseNoindex = (baseline.robotsMeta ?? '').toLowerCase().includes('noindex');
  const currNoindex = (current.robotsMeta ?? '').toLowerCase().includes('noindex');
  if (!baseNoindex && currNoindex) {
    findings.push({
      field: 'robotsMeta',
      severity: 'critical',
      message: 'Accidental noindex directive appeared on this page.',
      baselineValue: baseline.robotsMeta ?? 'index, follow',
      currentValue: current.robotsMeta,
    });
  }

  if (baseline.canonicalUrl && baseline.canonicalUrl !== current.canonicalUrl) {
    findings.push({
      field: 'canonicalUrl',
      severity: current.canonicalUrl ? 'warning' : 'critical',
      message: current.canonicalUrl
        ? 'Canonical URL changed from baseline.'
        : 'Canonical link tag was removed.',
      baselineValue: baseline.canonicalUrl,
      currentValue: current.canonicalUrl,
    });
  }

  if (baseline.title && !current.title) {
    findings.push({
      field: 'title',
      severity: 'critical',
      message: 'Page <title> tag was removed.',
      baselineValue: baseline.title,
      currentValue: null,
    });
  } else if (baseline.title && current.title && baseline.title !== current.title) {
    findings.push({
      field: 'title',
      severity: 'info',
      message: 'Page <title> changed from baseline.',
      baselineValue: baseline.title,
      currentValue: current.title,
    });
  }

  if (baseline.metaDescription && !current.metaDescription) {
    findings.push({
      field: 'metaDescription',
      severity: 'warning',
      message: 'Meta description was removed.',
      baselineValue: baseline.metaDescription,
      currentValue: null,
    });
  }

  const droppedSchemas = baseline.jsonLdTypes.filter(
    (t) => !current.jsonLdTypes.includes(t)
  );
  if (droppedSchemas.length > 0) {
    findings.push({
      field: 'jsonLdTypes',
      severity: 'warning',
      message: `Dropped JSON-LD schema type(s): ${droppedSchemas.join(', ')}.`,
      baselineValue: baseline.jsonLdTypes.join(', '),
      currentValue: current.jsonLdTypes.join(', ') || null,
    });
  }

  if (baseline.h1Texts.length > 0 && current.h1Texts.length === 0) {
    findings.push({
      field: 'h1Texts',
      severity: 'warning',
      message: 'H1 heading was removed.',
      baselineValue: baseline.h1Texts[0] ?? null,
      currentValue: null,
    });
  }

  if (baseline.wordCount >= 150 && current.wordCount < baseline.wordCount * 0.65) {
    findings.push({
      field: 'wordCount',
      severity: 'warning',
      message: `Body word count dropped sharply (${baseline.wordCount} → ${current.wordCount}).`,
      baselineValue: String(baseline.wordCount),
      currentValue: String(current.wordCount),
    });
  }

  return findings;
}

export async function captureSeoContract(rawUrl: string): Promise<{
  contract: SeoContract;
  reachable: boolean;
  note: string | null;
}> {
  const snap = await fetchOnPageSnapshot(rawUrl);
  return {
    contract: toSeoContract(snap),
    reachable: snap.reachable,
    note: snap.note,
  };
}
