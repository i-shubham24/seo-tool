import type { SecurityFinding } from './types.js';

export interface SecurityRuleSuppression {
  ruleId: string;
  filePattern?: string | null;
  languageExt?: string | null;
  learnedSuppressionRegex?: string | null;
}

function matchesGlobSuffix(target: string, pattern: string): boolean {
  const cleanPattern = pattern.trim().toLowerCase();
  if (!cleanPattern) return true;
  const cleanTarget = target.trim().toLowerCase();
  if (cleanPattern === '*') return true;
  // Safe glob matching supporting `*` without unbounded nested quantifiers
  const escaped = cleanPattern
    .slice(0, 140)
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  try {
    return new RegExp(escaped, 'i').test(cleanTarget);
  } catch {
    return cleanTarget.includes(cleanPattern.replace(/\*/g, ''));
  }
}

function matchesSafeRegex(haystack: string, rawRegex: string): boolean {
  if (!rawRegex || rawRegex.length > 160) return false;
  // Reject obvious catastrophic backtracking constructs
  if (/(\+|\*|\{\d+,\})\s*\)(\+|\*|\{)/.test(rawRegex)) {
    return false;
  }
  try {
    return new RegExp(rawRegex, 'i').test(haystack);
  } catch {
    return false;
  }
}

/**
 * Filters verified false-positive findings using learned project/organization rules
 * recorded from previous human feedback & Gemini critic calibrations.
 */
export function applyLearnedSuppressions(
  findings: SecurityFinding[],
  suppressions: SecurityRuleSuppression[] = []
): { findings: SecurityFinding[]; suppressedCount: number } {
  if (suppressions.length === 0 || findings.length === 0) {
    return { findings, suppressedCount: 0 };
  }

  let suppressedCount = 0;
  const filtered = findings.filter((f) => {
    const matched = suppressions.some((sup) => {
      if (sup.ruleId !== f.ruleId) return false;

      if (sup.filePattern && !matchesGlobSuffix(f.urlOrFile, sup.filePattern)) {
        return false;
      }

      if (sup.languageExt) {
        const ext = sup.languageExt.toLowerCase().startsWith('.')
          ? sup.languageExt.toLowerCase()
          : `.${sup.languageExt.toLowerCase()}`;
        if (!f.urlOrFile.toLowerCase().endsWith(ext)) {
          return false;
        }
      }

      if (sup.learnedSuppressionRegex) {
        const corpus = `${f.urlOrFile}\n${f.evidenceMasked}\n${f.title}`;
        return matchesSafeRegex(corpus, sup.learnedSuppressionRegex);
      }

      return Boolean(sup.filePattern || sup.languageExt);
    });

    if (matched) {
      suppressedCount++;
      return false;
    }
    return true;
  });

  return { findings: filtered, suppressedCount };
}
