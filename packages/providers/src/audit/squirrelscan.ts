import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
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

/**
 * Resolves the native `squirrel` binary without a shell (safe argv, works on Windows,
 * where spawn() cannot run npm's .cmd shims). Order: SQUIRREL_BIN, the installer's
 * native locations (same as the official npm wrapper), then `squirrel` on PATH.
 */
export function resolveSquirrelBinary(): string {
  const override = process.env.SQUIRREL_BIN?.trim();
  if (override) return override;
  const home = homedir();
  const win = process.platform === 'win32';
  const exe = win ? 'squirrel.exe' : 'squirrel';
  // The pinned npm package (apps/workers dependency) ships the native binary in-repo.
  const repoLocal = [
    join(process.cwd(), 'node_modules', 'squirrelscan', 'bin', exe),
    join(process.cwd(), 'apps', 'workers', 'node_modules', 'squirrelscan', 'bin', exe),
  ];
  const candidates = [
    ...repoLocal,
    ...(win
      ? [join(home, 'AppData', 'Local', 'squirrel', 'bin', exe), join(home, '.local', 'bin', exe)]
      : [join(home, '.local', 'bin', exe), '/usr/local/bin/squirrel', '/opt/homebrew/bin/squirrel']),
  ];
  return candidates.find((c) => existsSync(c)) ?? 'squirrel';
}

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
// ---------------------------------------------------------------------------
// Real SquirrelScan CLI report format (schemaVersion 1.x, CLI >= 0.0.19x)
// ---------------------------------------------------------------------------
const V1CheckItemSchema = z
  .object({
    id: z.string().optional(),
    label: z.string().optional(),
    sourcePages: z.array(z.string()).optional(),
    meta: z
      .object({ message: z.string().optional(), path: z.array(z.union([z.string(), z.number()])).optional() })
      .passthrough()
      .optional(),
  })
  .passthrough();

const V1CheckSchema = z
  .object({
    name: z.string(),
    status: z.string(),
    message: z.string().optional().default(''),
    affectedPages: z.array(z.string()).optional().default([]),
    affectedPagesCount: z.number().optional().default(0),
    items: z.array(V1CheckItemSchema).optional().default([]),
  })
  .passthrough();

/** One piece of diagnostic evidence attached to an issue row (what exactly failed). */
export interface AuditIssueEvidence {
  /** Specific error, e.g. "Article missing author.name" or an offending asset URL. */
  label: string;
  /** Raw item id: property path key, asset URL, @id, selector. */
  id?: string;
  /** Dotted JSON path when the crawler reports one, e.g. "offers.price". */
  path?: string;
}

const MAX_EVIDENCE_PER_PAGE = 8;

/** Evidence items that apply to one page: items listing it as a source, or keyed by its URL. */
function evidenceForPage(items: z.infer<typeof V1CheckItemSchema>[], url: string): AuditIssueEvidence[] {
  const norm = (u: string) => u.replace(/\/+$/, '');
  const target = norm(url);
  const out: AuditIssueEvidence[] = [];
  for (const it of items) {
    const pages = it.sourcePages?.map(norm);
    const applies = pages ? pages.includes(target) : it.id ? norm(it.id) === target : false;
    if (!applies) continue;
    const path = it.meta?.path?.length ? it.meta.path.join('.') : undefined;
    const label = (it.label ?? it.meta?.message ?? it.id ?? '').trim();
    if (!label) continue;
    out.push({ label, ...(it.id && it.id !== url ? { id: it.id } : {}), ...(path ? { path } : {}) });
    if (out.length >= MAX_EVIDENCE_PER_PAGE) break;
  }
  return out;
}

const V1ReportSchema = z
  .object({
    meta: z.object({ schemaVersion: z.string(), totalPages: z.number().optional().default(0) }).passthrough(),
    score: z
      .object({
        overall: z.number(),
        groups: z.array(z.object({ group: z.string(), score: z.number() }).passthrough()).optional().default([]),
        categories: z.array(z.object({ name: z.string(), score: z.number() })).optional().default([]),
      })
      .passthrough(),
    issues: z
      .array(
        z
          .object({
            ruleId: z.string(),
            name: z.string().optional(),
            description: z.string().optional(),
            solution: z.string().optional(),
            category: z.string().optional().default('Technical'),
            severity: z.string().optional().default('info'),
            checks: z.array(V1CheckSchema).optional().default([]),
          })
          .passthrough()
      )
      .optional()
      .default([]),
    infoChecks: z.array(z.object({ ruleId: z.string(), check: z.string() }).passthrough()).optional().default([]),
    skippedChecks: z.array(z.object({ ruleId: z.string() }).passthrough()).optional().default([]),
  })
  .passthrough();

/** Max per-page issue rows stored for one check, so huge sites don't flood the table. */
const MAX_PAGES_PER_CHECK = 50;

function slugCategory(name: string): string {
  return name
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function isV1Report(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as { meta?: { schemaVersion?: unknown }; score?: unknown };
  return typeof r.meta?.schemaVersion === 'string' && typeof r.score === 'object' && r.score !== null;
}

function mapV1Report(rawJson: unknown, fallbackDomain: string): NormalizedAuditResult {
  const r = V1ReportSchema.parse(rawJson);
  const issues: NormalizedAuditIssue[] = [];
  let orphanPagesCount = 0;
  let llmsMissing = false;

  for (const issue of r.issues) {
    for (const check of issue.checks) {
      if (check.status === 'pass') continue;
      const severity: AuditSeverity =
        check.status === 'fail'
          ? mapSquirrelSeverity(issue.severity) === 'info'
            ? 'warning'
            : 'critical'
          : mapSquirrelSeverity(issue.severity);
      if (/orphan/i.test(issue.ruleId)) orphanPagesCount += check.affectedPagesCount;
      if (issue.ruleId === 'ax/llms-txt' && /present/.test(check.name)) llmsMissing = true;

      const pages = check.affectedPages.length > 0 ? check.affectedPages : [`https://${fallbackDomain}/`];
      for (const url of pages.slice(0, MAX_PAGES_PER_CHECK)) {
        const ruleId = `${issue.ruleId}#${check.name}`;
        issues.push(
          NormalizedAuditIssueSchema.parse({
            ruleId,
            category: slugCategory(issue.category) || 'technical',
            severity,
            url,
            title: check.message || issue.name || issue.ruleId,
            description: issue.description,
            recommendation: issue.solution,
            fingerprintHash: computeIssueFingerprint(ruleId, url),
            metadata: {
              rule: issue.ruleId,
              check: check.name,
              affectedPagesCount: check.affectedPagesCount,
              // Raw crawler message for this check (kept verbatim; sanitized only on export).
              checkMessage: check.message,
              ...(() => {
                const evidence = evidenceForPage(check.items, url);
                return evidence.length > 0 ? { evidence, perPageCount: evidence.length } : {};
              })(),
            },
          })
        );
      }
    }
  }

  const llmsPresent = r.infoChecks.some((c) => c.ruleId === 'ax/llms-txt' && /present/.test(c.check));
  const aiGroup = r.score.groups.find((g) => g.group === 'ai');
  const skippedRuleIds = [...new Set(r.skippedChecks.map((c) => c.ruleId))];

  return NormalizedAuditResultSchema.parse({
    pagesCrawled: r.meta.totalPages,
    healthScore: Math.round(r.score.overall),
    geoScore: aiGroup ? Math.round(aiGroup.score) : null,
    orphanPagesCount,
    hasLlmsTxt: llmsPresent ? true : llmsMissing ? false : null,
    skippedRulesCount: skippedRuleIds.length,
    skippedRuleIds,
    categoryScores: Object.fromEntries(r.score.categories.map((c) => [slugCategory(c.name), Math.round(c.score)])),
    issues,
  });
}

export function mapSquirrelJsonToNormalized(
  rawJson: unknown,
  fallbackDomain: string
): NormalizedAuditResult {
  if (isV1Report(rawJson)) return mapV1Report(rawJson, fallbackDomain);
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
    // Newer SquirrelScan versions (0.0.19x) print the console summary on stdout even with
    // --format json, so ask for the JSON report in a file and read it back.
    const outDir = await mkdtemp(join(tmpdir(), 'squirrel-'));
    const outFile = join(outDir, 'report.json');
    args.push('--output', outFile);

    const { exitCode, stdout, stderr } = await new Promise<{
      exitCode: number | null;
      stdout: string;
      stderr: string;
    }>((resolve, reject) => {
      const child = spawn(resolveSquirrelBinary(), args, {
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
            `Failed to start the SquirrelScan CLI (${err.message}). Install it with \"pnpm --filter @seo/workers install\" or set SQUIRREL_BIN.`,
            null
          )
        );
      });

      child.on('close', (code) => {
        clearTimeout(timeoutTimer);
        const out = Buffer.concat(stdoutChunks).toString('utf8');
        const err = Buffer.concat(stderrChunks).toString('utf8').slice(0, 1000);
        if (timedOut) {
          void rm(outDir, { recursive: true, force: true }).catch(() => undefined);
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

    const fileOut = await readFile(outFile, 'utf8').catch(() => '');
    await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
    const trimmedOut = (fileOut.trim() || stdout).trim();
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
        `SquirrelScan did not return a readable JSON report (exit ${exitCode}): ${(stderr || stdout).slice(0, 400)}`,
        exitCode
      );
    }

    return mapSquirrelJsonToNormalized(parsedJson, domain);
  }
}
