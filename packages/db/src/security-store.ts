import { and, desc, eq, gt } from 'drizzle-orm';
import {
  globalSecurityIntelCache,
  securityAuditIssues,
  securityAuditRuns,
  securityChecklistItems,
  type SecurityChecklistStatus,
  type SecurityGrade,
  type SecuritySeverity,
} from './schema.js';
import { buildInitialChecklistSeedRows } from './security-checklist-catalog.js';
import type { Database } from './tenant.js';

export interface SecurityIssueInput {
  category: string;
  ruleId: string;
  cweId?: string;
  owaspRef?: string;
  checklistItemKeys: string[];
  severity: SecuritySeverity;
  urlOrFile: string;
  lineNumber?: number;
  title: string;
  description: string;
  evidenceMasked: string;
  recommendation: string;
  fingerprintHash: string;
}

export interface SecurityChecklistUpdateInput {
  checklistScope: 'production_103' | 'architecture_resilience';
  itemKey: string;
  status: 'pass' | 'fail' | 'warn' | 'not_applicable';
  autoSource: string;
  evidenceSummary: string;
}

export async function ensureProjectSecurityChecklistSeeded(
  tx: Database,
  organizationId: string,
  projectId: string
): Promise<void> {
  const existing = await tx
    .select({ id: securityChecklistItems.id })
    .from(securityChecklistItems)
    .where(eq(securityChecklistItems.projectId, projectId))
    .limit(1);

  if (existing.length > 0) return;

  const rows = buildInitialChecklistSeedRows(organizationId, projectId);
  await tx
    .insert(securityChecklistItems)
    .values(rows)
    .onConflictDoNothing();
}

export async function persistCompletedSecurityRun(
  tx: Database,
  input: {
    organizationId: string;
    projectId: string;
    runId: string;
    overallScore: number;
    grade: SecurityGrade;
    categoryScores: Record<string, number>;
    summary: Record<string, unknown>;
    toolVersions: Record<string, string>;
    findings: SecurityIssueInput[];
    checklistUpdates: SecurityChecklistUpdateInput[];
  }
): Promise<void> {
  await ensureProjectSecurityChecklistSeeded(tx, input.organizationId, input.projectId);

  // Determine previous completed run fingerprints for regression diffing
  const prevRuns = await tx
    .select({ id: securityAuditRuns.id })
    .from(securityAuditRuns)
    .where(
      and(
        eq(securityAuditRuns.projectId, input.projectId),
        eq(securityAuditRuns.status, 'completed')
      )
    )
    .orderBy(desc(securityAuditRuns.completedAt))
    .limit(1);

  const prevFpSet = new Set<string>();
  const prevRunId = prevRuns[0]?.id;
  if (prevRunId && prevRunId !== input.runId) {
    const prevIssues = await tx
      .select({ fingerprintHash: securityAuditIssues.fingerprintHash })
      .from(securityAuditIssues)
      .where(eq(securityAuditIssues.runId, prevRunId));
    for (const row of prevIssues) {
      prevFpSet.add(row.fingerprintHash);
    }
  }

  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let infoCount = 0;

  if (input.findings.length > 0) {
    const issueRows = input.findings.map((f) => {
      if (f.severity === 'critical') criticalCount++;
      else if (f.severity === 'high') highCount++;
      else if (f.severity === 'medium') mediumCount++;
      else if (f.severity === 'low') lowCount++;
      else infoCount++;

      return {
        organizationId: input.organizationId,
        projectId: input.projectId,
        runId: input.runId,
        category: f.category,
        ruleId: f.ruleId,
        cweId: f.cweId ?? null,
        owaspRef: f.owaspRef ?? null,
        checklistItemKeys: f.checklistItemKeys,
        severity: f.severity,
        status: 'open' as const,
        diffStatus: prevFpSet.has(f.fingerprintHash)
          ? ('persisting' as const)
          : ('new' as const),
        urlOrFile: f.urlOrFile,
        lineNumber: f.lineNumber ?? null,
        title: f.title,
        description: f.description,
        evidenceMasked: f.evidenceMasked,
        recommendation: f.recommendation,
        fingerprintHash: f.fingerprintHash,
      };
    });

    await tx.insert(securityAuditIssues).values(issueRows);
  }

  // Update matching checklist rows automatically (preserving manually marked N/A)
  for (const upd of input.checklistUpdates) {
    await tx
      .update(securityChecklistItems)
      .set({
        status: upd.status as SecurityChecklistStatus,
        autoSource: upd.autoSource,
        evidenceSummary: upd.evidenceSummary,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(securityChecklistItems.projectId, input.projectId),
          eq(securityChecklistItems.checklistScope, upd.checklistScope),
          eq(securityChecklistItems.itemKey, upd.itemKey)
        )
      );
  }

  await tx
    .update(securityAuditRuns)
    .set({
      status: 'completed',
      overallScore: input.overallScore,
      grade: input.grade,
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
      infoCount,
      categoryScoresJson: input.categoryScores,
      summaryJson: input.summary,
      toolVersionsJson: input.toolVersions,
      completedAt: new Date(),
    })
    .where(eq(securityAuditRuns.id, input.runId));
}

export function createPostgresSecurityIntelCache(db: Database) {
  return {
    async get(cacheHash: string): Promise<Record<string, unknown> | null> {
      const [row] = await db
        .select({ payloadJson: globalSecurityIntelCache.payloadJson })
        .from(globalSecurityIntelCache)
        .where(
          and(
            eq(globalSecurityIntelCache.cacheHash, cacheHash),
            gt(globalSecurityIntelCache.expiresAt, new Date())
          )
        )
        .limit(1);
      return (row?.payloadJson as Record<string, unknown> | undefined) ?? null;
    },
    async set(input: {
      cacheHash: string;
      source:
        | 'mdn_observatory'
        | 'crtsh'
        | 'osv_batch'
        | 'safe_browsing'
        | 'urlhaus'
        | 'abuseipdb'
        | 'ssllabs';
      subjectKey: string;
      payloadJson: Record<string, unknown>;
      ttlDays: number;
    }): Promise<void> {
      const expiresAt = new Date(Date.now() + input.ttlDays * 86_400_000);
      await db
        .insert(globalSecurityIntelCache)
        .values({
          cacheHash: input.cacheHash,
          source: input.source,
          subjectKey: input.subjectKey,
          payloadJson: input.payloadJson,
          fetchedAt: new Date(),
          expiresAt,
        })
        .onConflictDoUpdate({
          target: globalSecurityIntelCache.cacheHash,
          set: {
            payloadJson: input.payloadJson,
            fetchedAt: new Date(),
            expiresAt,
          },
        });
    },
  };
}
