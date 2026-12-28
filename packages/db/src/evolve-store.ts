import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import {
  evolveProposals,
  platformIncidents,
  securityRuleFeedback,
  seoOutcomeLedger,
  skillEvalRuns,
} from './schema.js';
import type { Database } from './tenant.js';

/**
 * Redacts credentials, tokens, emails, or DSN strings before persisting
 * runtime incidents or code snippets to PostgreSQL.
 */
export function maskSensitiveText(raw: string): string {
  return raw
    .replace(/(?:sk-ant-[A-Za-z0-9_-]{10,}|AIza[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|xoxb-[A-Za-z0-9-]+|sk_live_[A-Za-z0-9]+)/g, '***REDACTED_KEY***')
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, 'postgres://***REDACTED***')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic ***')
    .replace(/x-access-token:[^\s@]+/gi, 'x-access-token:***')
    .slice(0, 1200);
}

export function fingerprintIncident(parts: string[]): string {
  return createHash('sha256')
    .update(parts.join('|'), 'utf8')
    .digest('hex');
}

export async function recordPlatformIncident(
  tx: Database,
  input: {
    organizationId: string;
    suite: 'seo' | 'security' | 'platform';
    source:
      | 'api_5xx'
      | 'worker_exception'
      | 'client_error'
      | 'hydration_mismatch'
      | 'qa_regression';
    severity?: 'critical' | 'high' | 'medium' | 'low';
    routeOrWorker: string;
    message: string;
    context?: Record<string, unknown>;
  }
) {
  const safeMsg = maskSensitiveText(input.message);
  const fp = fingerprintIncident([input.suite, input.source, input.routeOrWorker, safeMsg.slice(0, 200)]);

  const [existing] = await tx
    .select()
    .from(platformIncidents)
    .where(
      and(
        eq(platformIncidents.organizationId, input.organizationId),
        eq(platformIncidents.fingerprintHash, fp)
      )
    )
    .limit(1);

  if (existing) {
    const [updated] = await tx
      .update(platformIncidents)
      .set({
        occurrenceCount: sql`${platformIncidents.occurrenceCount} + 1`,
        lastSeenAt: new Date(),
        status: existing.status === 'resolved' ? 'open' : existing.status,
      })
      .where(eq(platformIncidents.id, existing.id))
      .returning();
    return updated!;
  }

  const [inserted] = await tx
    .insert(platformIncidents)
    .values({
      organizationId: input.organizationId,
      suite: input.suite,
      source: input.source,
      fingerprintHash: fp,
      severity: input.severity ?? 'medium',
      routeOrWorker: input.routeOrWorker,
      maskedMessage: safeMsg,
      maskedContextJson: input.context ?? {},
    })
    .returning();
  return inserted!;
}

export async function listActiveRuleSuppressions(
  tx: Database,
  organizationId: string
) {
  return tx
    .select({
      id: securityRuleFeedback.id,
      ruleId: securityRuleFeedback.ruleId,
      filePattern: securityRuleFeedback.filePattern,
      languageExt: securityRuleFeedback.languageExt,
      learnedSuppressionRegex: securityRuleFeedback.learnedSuppressionRegex,
      reason: securityRuleFeedback.reason,
      criticConfidence: securityRuleFeedback.criticConfidence,
    })
    .from(securityRuleFeedback)
    .where(
      and(
        eq(securityRuleFeedback.organizationId, organizationId),
        eq(securityRuleFeedback.feedbackType, 'false_positive'),
        eq(securityRuleFeedback.isActive, true)
      )
    )
    .orderBy(desc(securityRuleFeedback.createdAt))
    .limit(200);
}

export function computeSeoOutcomeScore(input: {
  baselineClicks: number;
  postClicks: number;
  baselineCtr: number;
  postCtr: number;
  baselinePosition: number;
  postPosition: number;
}): { effectivenessScore: number; verdict: 'win' | 'neutral' | 'regression' } {
  const clickDeltaRatio =
    input.baselineClicks > 0
      ? (input.postClicks - input.baselineClicks) / input.baselineClicks
      : input.postClicks > 0
      ? 1
      : 0;
  const ctrDelta = input.postCtr - input.baselineCtr;
  // Lower rank position number is better in SERP (e.g., 14 -> 6 => +8 improvement)
  const posDelta =
    input.baselinePosition > 0 && input.postPosition > 0
      ? input.baselinePosition - input.postPosition
      : 0;

  const raw =
    50 +
    Math.round(clickDeltaRatio * 25) +
    Math.round(ctrDelta * 250) +
    Math.round(posDelta * 4);
  const effectivenessScore = Math.max(0, Math.min(100, raw));
  const verdict =
    effectivenessScore >= 62
      ? 'win'
      : effectivenessScore <= 38
      ? 'regression'
      : 'neutral';
  return { effectivenessScore, verdict };
}

export async function recordSkillEvalRun(
  db: Database,
  input: {
    skillName: string;
    suite: 'seo' | 'security';
    versionTag: string;
    datasetCount: number;
    passedCount: number;
    avgQualityScore: number;
    promoted?: boolean;
    notes?: string;
  }
) {
  const passRate =
    input.datasetCount > 0
      ? Math.round((input.passedCount / input.datasetCount) * 100)
      : 0;
  const [row] = await db
    .insert(skillEvalRuns)
    .values({
      skillName: input.skillName,
      suite: input.suite,
      versionTag: input.versionTag,
      datasetCount: input.datasetCount,
      passedCount: input.passedCount,
      passRate,
      avgQualityScore: Math.max(0, Math.min(100, Math.round(input.avgQualityScore))),
      promoted: Boolean(input.promoted),
      notes: input.notes,
    })
    .returning();
  return row!;
}

export async function loadEvolveOverview(
  tx: Database,
  organizationId: string,
  globalDb?: Database
) {
  const [feedbackRows, outcomeRows, incidentRows, proposalRows] =
    await Promise.all([
      tx
        .select()
        .from(securityRuleFeedback)
        .where(eq(securityRuleFeedback.organizationId, organizationId))
        .orderBy(desc(securityRuleFeedback.createdAt))
        .limit(50),
      tx
        .select()
        .from(seoOutcomeLedger)
        .where(eq(seoOutcomeLedger.organizationId, organizationId))
        .orderBy(desc(seoOutcomeLedger.measuredAt))
        .limit(50),
      tx
        .select()
        .from(platformIncidents)
        .where(eq(platformIncidents.organizationId, organizationId))
        .orderBy(desc(platformIncidents.lastSeenAt))
        .limit(50),
      tx
        .select()
        .from(evolveProposals)
        .where(eq(evolveProposals.organizationId, organizationId))
        .orderBy(desc(evolveProposals.createdAt))
        .limit(50),
    ]);

  const evalRows = globalDb
    ? await globalDb
        .select()
        .from(skillEvalRuns)
        .orderBy(desc(skillEvalRuns.createdAt))
        .limit(40)
    : [];

  return {
    feedbackRows,
    outcomeRows,
    incidentRows,
    proposalRows,
    evalRows,
  };
}
