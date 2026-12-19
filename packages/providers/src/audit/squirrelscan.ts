import { spawn } from 'node:child_process';
import { z } from 'zod';
import {
  AuditBlockedError,
  AuditExecutionError,
  AuditRedirectError,
  AuditRunInputSchema,
  AuditUnreachableError,
  NormalizedAuditIssueSchema,
  NormalizedAuditResultSchema,
  type AuditProvider,
  type AuditRunInput,
  type AuditSeverity,
  type NormalizedAuditIssue,
  type NormalizedAuditResult,
} from './types.js';
import { computeIssueFingerprint } from './url-fingerprint.js';
import { validateAuditTargetDomain } from './validate-target.js';

import run1Fixture from '../../test/fixtures/squirrelscan-run1.json' with { type: 'json' };
import run2Fixture from '../../test/fixtures/squirrelscan-run2.json' with { type: 'json' };
import skippedFixture from '../../test/fixtures/squirrelscan-skipped.json' with { type: 'json' };

const SQUIRREL_TIMEOUT_MS = 600_000;

const RawSquirrelIssueSchema = z
  .object({
    ruleId: z.string().optional(),
    rule_id: z.string().optional(),
    id: z.string().optional(),
    category: z.string().optional().default('technical'),
    severity: z.string().optional().default('notice'),
    url: z.string().optional(),
    pageUrl: z.string().optional(),
    title: z.string().optional(),
    message: z.string().optional(),
    description: z.string().optional(),
    recommendation: z.string().optional(),
    fix: z.string().optional(),
    metadata: z.record(z.unknown()).optional(),
  })
  .passthrough();

const RawSquirrelReportSchema = z
  .object({
    pagesCrawled: z.number().int().nonnegative().optional(),
    pages_crawled: z.number().int().nonnegative().optional(),
    healthScore: z.number().min(0).max(100).optional(),
    health_score: z.number().min(0).max(100).optional(),
    overallScore: z.number().min(0).max(100).optional(),
    score: z.number().min(0).max(100).optional(),
    geoScore: z.number().min(0).max(100).nullable().optional(),
    geo_score: z.number().min(0).max(100).nullable().optional(),
    orphanPagesCount: z.number().int().nonnegative().optional(),
    orphan_pages_count: z.number().int().nonnegative().optional(),
    hasLlmsTxt: z.boolean().nullable().optional(),
    has_llms_txt: z.boolean().nullable().optional(),
    skippedRulesCount: z.number().int().nonnegative().optional(),
    skipped_rules_count: z.number().int().nonnegative().optional(),
    skippedRuleIds: z.array(z.string()).optional(),
    skipped_rule_ids: z.array(z.string()).optional(),
    categoryScores: z.record(z.number()).optional(),
    category_scores: z.record(z.number()).optional(),
    issues: z.array(RawSquirrelIssueSchema).optional(),
    findings: z.array(RawSquirrelIssueSchema).optional(),
  })
  .passthrough();

function mapSquirrelSeverity(rawSeverity: string): AuditSeverity {
  const s = rawSeverity.trim().toLowerCase();
  if (s === 'error' || s === 'critical' || s === 'high') return 'critical';
  if (s === 'warning' || s === 'warn' || s === 'medium') return 'warning';
  return 'info';
}

/**
 * Isolates raw SquirrelScan JSON parsing into a single pure adapter function.
 */
export function mapSquirrelJsonToNormalized(
  rawJson: unknown,
  fallbackDomain: string
): NormalizedAuditResult {
  const parsed = RawSquirrelReportSchema.parse(rawJson);

  const rawIssues = parsed.issues ?? parsed.findings ?? [];
  const issues: NormalizedAuditIssue[] = rawIssues.map((item) => {
    const ruleId = item.ruleId ?? item.rule_id ?? item.id ?? 'unknown-rule';
    const url = item.url ?? item.pageUrl ?? `https://${fallbackDomain}/`;
    const title = item.title ?? item.message ?? ruleId;

    return NormalizedAuditIssueSchema.parse({
      ruleId,
      category: item.category ?? 'technical',
      severity: mapSquirrelSeverity(item.severity ?? 'notice'),
      url,
      title,
      description: item.description ?? item.message,
      recommendation: item.recommendation ?? item.fix,
      fingerprintHash: computeIssueFingerprint(ruleId, url),
      metadata: item.metadata ?? {},
    });
  });

  const skippedRuleIds = parsed.skippedRuleIds ?? parsed.skipped_rule_ids ?? [];
  const skippedRulesCount =
    parsed.skippedRulesCount ?? parsed.skipped_rules_count ?? skippedRuleIds.length;

  const healthScore = Math.round(
    parsed.healthScore ??
      parsed.health_score ??
      parsed.overallScore ??
      parsed.score ??
      100
  );

  const rawGeo =
    parsed.geoScore !== undefined ? parsed.geoScore : parsed.geo_score;

  return NormalizedAuditResultSchema.parse({
    pagesCrawled: parsed.pagesCrawled ?? parsed.pages_crawled ?? 0,
    healthScore,
    geoScore: rawGeo !== undefined && rawGeo !== null ? Math.round(rawGeo) : null,
    orphanPagesCount:
      parsed.orphanPagesCount ?? parsed.orphan_pages_count ?? 0,
    hasLlmsTxt:
      parsed.hasLlmsTxt !== undefined
        ? parsed.hasLlmsTxt
        : (parsed.has_llms_txt ?? null),
    skippedRulesCount,
    skippedRuleIds,
    categoryScores:
      parsed.categoryScores ?? parsed.category_scores ?? {},
    issues,
  });
}

function getMockFixture(fixtureName?: string): unknown {
  if (fixtureName === 'run2') return run2Fixture;
  if (fixtureName === 'skipped') return skippedFixture;
  return run1Fixture;
}

export class SquirrelScanProvider implements AuditProvider {
  async runAudit(rawInput: AuditRunInput): Promise<NormalizedAuditResult> {
    const input = AuditRunInputSchema.parse(rawInput);
    const domain = await validateAuditTargetDomain(input.domain);

    if (process.env.MOCK_AUDIT_PROVIDER === 'true') {
      const mockExitCode = process.env.MOCK_AUDIT_EXIT_CODE
        ? Number(process.env.MOCK_AUDIT_EXIT_CODE)
        : 0;
      if (mockExitCode === 3) throw new AuditBlockedError();
      if (mockExitCode === 4) throw new AuditRedirectError();
      if (mockExitCode === 5) throw new AuditUnreachableError();

      return mapSquirrelJsonToNormalized(
        getMockFixture(input.fixtureName),
        domain
      );
    }

    const args = [
      'audit',
      `https://${domain}`,
      '--offline',
      '--level',
      input.level,
      '--max-pages',
      String(input.maxPages),
      '--format',
      'json',
    ];
    if (input.disableDiscoveryProbes) {
      args.push('--disable-discovery-probes');
    }

    const { exitCode, stdout, stderr } = await new Promise<{
      exitCode: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn('squirrel', args, {
        shell: false,
        env: {
          ...process.env,
          NO_TELEMETRY: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      let timedOut = false;

      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        setTimeout(() => {
          if (!child.killed) {
            child.kill('SIGKILL');
          }
        }, 5_000).unref();
      }, SQUIRREL_TIMEOUT_MS);

      child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

      child.on('error', (err) => {
        clearTimeout(timeoutTimer);
        reject(
          new AuditExecutionError(
            `Failed to spawn squirrel CLI: ${err.message}`,
            null
          )
        );
      });

      child.on('close', (code) => {
        clearTimeout(timeoutTimer);
        const out = Buffer.concat(stdoutChunks).toString('utf8');
        const err = Buffer.concat(stderrChunks).toString('utf8').slice(0, 1000);
        if (timedOut) {
          reject(new AuditUnreachableError('SquirrelScan audit timed out.'));
          return;
        }
        resolve({ exitCode: code, stdout: out, stderr: err });
      });
    });

    if (exitCode === 3) {
      throw new AuditBlockedError();
    }
    if (exitCode === 4) {
      throw new AuditRedirectError();
    }
    if (exitCode === 5) {
      throw new AuditUnreachableError();
    }

    const trimmedOut = stdout.trim();
    if (!trimmedOut) {
      throw new AuditExecutionError(
        `SquirrelScan returned empty output (exit ${exitCode}): ${stderr}`,
        exitCode
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(trimmedOut);
    } catch {
      throw new AuditExecutionError(
        `SquirrelScan emitted invalid JSON (exit ${exitCode}): ${stderr}`,
        exitCode
      );
    }

    return mapSquirrelJsonToNormalized(parsedJson, domain);
  }
}
