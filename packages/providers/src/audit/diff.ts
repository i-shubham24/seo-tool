import type {
  AuditDiffStatus,
  AuditSeverity,
  NormalizedAuditIssue,
} from './types.js';

export interface DiffedAuditIssue extends NormalizedAuditIssue {
  diffStatus: AuditDiffStatus;
}

export interface AuditDiffSummary {
  issues: DiffedAuditIssue[];
  newIssuesCount: number;
  fixedIssuesCount: number;
  persistingIssuesCount: number;
  skippedUnchangedCount: number;
  activeCriticalCount: number;
  activeWarningCount: number;
  activeInfoCount: number;
}

const SEVERITY_RANK: Record<AuditSeverity, number> = {
  critical: 3,
  warning: 2,
  info: 1,
};

function deduplicateByFingerprint(
  issues: NormalizedAuditIssue[]
): Map<string, NormalizedAuditIssue> {
  const map = new Map<string, NormalizedAuditIssue>();
  for (const issue of issues) {
    const existing = map.get(issue.fingerprintHash);
    if (
      !existing ||
      SEVERITY_RANK[issue.severity] > SEVERITY_RANK[existing.severity]
    ) {
      map.set(issue.fingerprintHash, issue);
    }
  }
  return map;
}

/**
 * Pure crawl-to-crawl regression diff engine.
 * - Compares current issues against active issues from the most recent `completed` run.
 * - Never marks a missing issue as `fixed` if its `ruleId` appears in `currentSkippedRuleIds`.
 * - Active severity counts strictly exclude `fixed` rows.
 */
export function computeAuditDiff(params: {
  currentIssues: NormalizedAuditIssue[];
  previousIssues: NormalizedAuditIssue[];
  currentSkippedRuleIds?: string[];
}): AuditDiffSummary {
  const skippedSet = new Set(
    (params.currentSkippedRuleIds ?? []).map((r) => r.trim().toLowerCase())
  );

  const currentMap = deduplicateByFingerprint(params.currentIssues);
  const previousMap = deduplicateByFingerprint(params.previousIssues);

  const issues: DiffedAuditIssue[] = [];
  let newIssuesCount = 0;
  let persistingIssuesCount = 0;
  let fixedIssuesCount = 0;
  let skippedUnchangedCount = 0;

  let activeCriticalCount = 0;
  let activeWarningCount = 0;
  let activeInfoCount = 0;

  for (const [fp, curr] of currentMap.entries()) {
    const diffStatus: AuditDiffStatus = previousMap.has(fp)
      ? 'persisting'
      : 'new';

    if (diffStatus === 'new') {
      newIssuesCount += 1;
    } else {
      persistingIssuesCount += 1;
    }

    if (curr.severity === 'critical') activeCriticalCount += 1;
    else if (curr.severity === 'warning') activeWarningCount += 1;
    else activeInfoCount += 1;

    issues.push({
      ...curr,
      diffStatus,
    });
  }

  for (const [fp, prev] of previousMap.entries()) {
    if (currentMap.has(fp)) continue;

    if (skippedSet.has(prev.ruleId.trim().toLowerCase())) {
      skippedUnchangedCount += 1;
      continue;
    }

    fixedIssuesCount += 1;
    issues.push({
      ...prev,
      diffStatus: 'fixed',
    });
  }

  return {
    issues,
    newIssuesCount,
    fixedIssuesCount,
    persistingIssuesCount,
    skippedUnchangedCount,
    activeCriticalCount,
    activeWarningCount,
    activeInfoCount,
  };
}
