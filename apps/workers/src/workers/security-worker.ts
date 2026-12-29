import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import {
  resolveGeminiApiKeys,
  runSecurityCodeTriage,
  runSecurityFpCritic,
} from '@seo/ai';
import {
  createPostgresSecurityIntelCache,
  decryptSecret,
  getAppDb,
  listActiveRuleSuppressions,
  persistCompletedSecurityRun,
  withTenantContext,
} from '@seo/db';
import {
  projects,
  securityAuditRuns,
  securityRepoConnections,
  securityRuleFeedback,
} from '@seo/db/schema';
import { createDbBudgetChecker, createDbLedgerWriter } from '../ai-ledger.js';
import {
  collectCodeFilesFromDirectory,
  deduplicateChecklistUpdates,
  makeSecurityFinding,
  runLiveSecurityScan,
  scanCodeFileEntries,
  scoreToGrade,
  type CodeFileEntry,
  type SecurityChecklistUpdate,
  type SecurityFinding,
} from '@seo/providers/security';
import type { SecurityJobPayload } from '../queues.js';

const execFileAsync = promisify(execFile);
const WORKSPACE_CACHE_ROOT = join(tmpdir(), 'ax-sec-repos');

function validateGitRepoCloneUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS Git repository URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Repository URL must not embed credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or internal repository hosts are forbidden.');
  }
  return parsed.toString();
}

async function runGit(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync('git', args, {
    timeout: 45_000,
    maxBuffer: 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
    },
  });
}

/**
 * Removes legacy random `ax-sec-clone-*` temp copies and any cached repo folder
 * belonging to this project that was disconnected from the project.
 */
async function cleanupRepoCopies(
  projectId: string,
  activeRepoIds: Set<string>
): Promise<void> {
  try {
    const tmpEntries = await readdir(tmpdir(), { withFileTypes: true });
    for (const d of tmpEntries) {
      if (d.isDirectory() && d.name.startsWith('ax-sec-clone-')) {
        await rm(join(tmpdir(), d.name), { recursive: true, force: true }).catch(
          () => undefined
        );
      }
    }
    await mkdir(WORKSPACE_CACHE_ROOT, { recursive: true });
    const cacheEntries = await readdir(WORKSPACE_CACHE_ROOT, {
      withFileTypes: true,
    });
    const prefix = `${projectId}_`;
    for (const d of cacheEntries) {
      if (!d.isDirectory() || !d.name.startsWith(prefix)) continue;
      const cachedRepoId = d.name.slice(prefix.length);
      if (!activeRepoIds.has(cachedRepoId)) {
        await rm(join(WORKSPACE_CACHE_ROOT, d.name), {
          recursive: true,
          force: true,
        }).catch(() => undefined);
      }
    }
  } catch {
    // non-fatal cleanup guard
  }
}

/**
 * Syncs a single deterministic working directory per connected repository:
 * updates in-place with shallow `fetch + reset --hard` when present,
 * or overwrites cleanly on first run / URL change — never creates duplicate copies.
 */
async function syncAndCollectRepoFiles(input: {
  projectId: string;
  repoId: string;
  repoUrl: string;
  branch: string;
  plainToken?: string | null;
}): Promise<{ files: CodeFileEntry[]; gitDiffText: string }> {
  const safeUrl = validateGitRepoCloneUrl(input.repoUrl);
  const safeBranch = input.branch.replace(/[^a-zA-Z0-9._/-]/g, '') || 'main';
  await mkdir(WORKSPACE_CACHE_ROOT, { recursive: true });
  const repoDir = join(WORKSPACE_CACHE_ROOT, `${input.projectId}_${input.repoId}`);

  const authArgs: string[] = [];
  if (input.plainToken) {
    const basic = Buffer.from(`x-access-token:${input.plainToken}`, 'utf8').toString(
      'base64'
    );
    authArgs.push('-c', `http.extraHeader=Authorization: Basic ${basic}`);
  }

  let updatedInPlace = false;
  if (existsSync(join(repoDir, '.git'))) {
    try {
      await runGit(['-C', repoDir, 'remote', 'set-url', 'origin', safeUrl]);
      try {
        await runGit([
          ...authArgs,
          '-C',
          repoDir,
          'fetch',
          '--depth=25',
          'origin',
          safeBranch,
        ]);
      } catch {
        await runGit([
          ...authArgs,
          '-C',
          repoDir,
          'fetch',
          '--depth=25',
          'origin',
          'HEAD',
        ]);
      }
      await runGit(['-C', repoDir, 'reset', '--hard', 'FETCH_HEAD']);
      await runGit(['-C', repoDir, 'clean', '-fdx']);
      updatedInPlace = true;
    } catch {
      updatedInPlace = false;
    }
  }

  if (!updatedInPlace) {
    await rm(repoDir, { recursive: true, force: true }).catch(() => undefined);
    await mkdir(repoDir, { recursive: true });
    try {
      await runGit([
        ...authArgs,
        'clone',
        '--depth=25',
        '--single-branch',
        '--branch',
        safeBranch,
        '--',
        safeUrl,
        repoDir,
      ]);
    } catch (branchErr) {
      if (safeBranch === 'main' || safeBranch === 'master') {
        await rm(repoDir, { recursive: true, force: true }).catch(() => undefined);
        await mkdir(repoDir, { recursive: true });
        await runGit([
          ...authArgs,
          'clone',
          '--depth=25',
          '--single-branch',
          '--',
          safeUrl,
          repoDir,
        ]);
      } else {
        throw branchErr;
      }
    }
  }

  const files = await collectCodeFilesFromDirectory(repoDir);
  const gitDiffRes = await execFileAsync(
    'git',
    ['-C', repoDir, 'log', '-n', '25', '-p', '--no-color', '--unified=1'],
    { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
  ).catch(() => ({ stdout: '' }));

  return { files, gitDiffText: gitDiffRes.stdout ?? '' };
}

export async function processSecurityAuditJob(
  payload: SecurityJobPayload
): Promise<{ runId: string; status: string; overallScore: number }> {
  const tenantCtx = {
    orgId: payload.organizationId,
    userId: payload.userId,
    role: 'agency_super_admin' as const,
  };

  const cache = createPostgresSecurityIntelCache(getAppDb());

  const projectInfo = await withTenantContext(tenantCtx, async (tx) => {
    await tx
      .update(securityAuditRuns)
      .set({ status: 'running', startedAt: new Date() })
      .where(eq(securityAuditRuns.id, payload.runId));

    const [proj] = await tx
      .select({
        id: projects.id,
        normalizedDomain: projects.normalizedDomain,
      })
      .from(projects)
      .where(eq(projects.id, payload.projectId))
      .limit(1);

    const repos = await tx
      .select()
      .from(securityRepoConnections)
      .where(eq(securityRepoConnections.projectId, payload.projectId));

    const suppressions = await listActiveRuleSuppressions(tx, payload.organizationId);

    return { proj, repos, suppressions };
  });

  if (!projectInfo.proj) {
    throw new Error(`Project ${payload.projectId} not found`);
  }
  const targetProject = projectInfo.proj;

  async function reportProgress(pct: number, stage: string) {
    await withTenantContext(tenantCtx, async (tx) => {
      await tx
        .update(securityAuditRuns)
        .set({
          summaryJson: {
            scanType: payload.scanType,
            progressPct: pct,
            progressStage: stage,
          },
        })
        .where(eq(securityAuditRuns.id, payload.runId));
    }).catch(() => undefined);
  }

  try {
    const allFindings: SecurityFinding[] = [];
    const allUpdates: SecurityChecklistUpdate[] = [];
    const categoryScores: Record<string, number> = {};
    const summary: Record<string, unknown> = {
      scanType: payload.scanType,
      progressPct: 100,
      progressStage: 'Completed',
    };

    let liveScore: number | null = null;
    let codeScore: number | null = null;
    let scannedFilesForDeepAi: CodeFileEntry[] = [];

    await reportProgress(12, 'Initializing security scanners...');

    if (payload.scanType === 'live' || payload.scanType === 'full') {
      await reportProgress(25, `Scanning live target (${targetProject.normalizedDomain})...`);
      const live = await runLiveSecurityScan(targetProject.normalizedDomain, {
        cache,
        suppressions: projectInfo.suppressions,
      });
      liveScore = live.overallScore;
      allFindings.push(...live.findings);
      allUpdates.push(...live.checklistUpdates);
      Object.assign(categoryScores, live.categoryScores);
      summary.live = live.summary;
    }

    const repoErrors = new Map<string, string>();
    const repoSucceededIds = new Set<string>();

    if (payload.scanType === 'repo' || payload.scanType === 'full') {
      let files: CodeFileEntry[] = payload.inlineFiles ?? [];
      const gitHistoryLogs: Array<{ repoTag: string; diffText: string }> = [];
      if (files.length === 0 && projectInfo.repos.length > 0) {
        await cleanupRepoCopies(
          targetProject.id,
          new Set(projectInfo.repos.map((r) => r.id))
        );
        const clonedSets: CodeFileEntry[][] = [];
        for (let idx = 0; idx < projectInfo.repos.length; idx++) {
          const repo = projectInfo.repos[idx]!;
          const multi = projectInfo.repos.length > 1;
          const rawTag = repo.repoLabel?.trim() || repo.repoRole || 'repo';
          const tag = rawTag.replace(/[^a-zA-Z0-9_-]/g, '-');
          const pct = Math.min(70, 35 + Math.round(((idx + 0.5) / projectInfo.repos.length) * 35));
          await reportProgress(
            pct,
            `Syncing ${tag} (${idx + 1}/${projectInfo.repos.length})...`
          );
          try {
            let plainToken: string | null = null;
            if (repo.encryptedToken && repo.encryptionIv && repo.encryptionAuthTag) {
              plainToken = decryptSecret({
                encryptedRefreshToken: repo.encryptedToken,
                encryptionIv: repo.encryptionIv,
                encryptionAuthTag: repo.encryptionAuthTag,
              });
            }
            const synced = await syncAndCollectRepoFiles({
              projectId: targetProject.id,
              repoId: repo.id,
              repoUrl: repo.repoUrl,
              branch: repo.defaultBranch,
              plainToken,
            });
            repoSucceededIds.add(repo.id);
            clonedSets.push(
              synced.files.map((f) => ({
                path: multi ? `${tag}/${f.path}` : f.path,
                content: f.content,
              }))
            );
            if (synced.gitDiffText.length > 0) {
              gitHistoryLogs.push({ repoTag: tag, diffText: synced.gitDiffText });
            }
          } catch (repoErr) {
            const rawErr = repoErr instanceof Error ? repoErr.message : String(repoErr);
            const safeErr = rawErr
              .replace(/x-access-token:[^\s@]+/gi, 'x-access-token:***')
              .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic ***')
              .slice(0, 300);
            repoErrors.set(repo.id, safeErr);
            allFindings.push(
              makeSecurityFinding({
                category: 'architecture_ops',
                ruleId: 'repo-clone-failed',
                checklistItemKeys: ['prod-066'],
                severity: 'medium',
                urlOrFile: repo.repoUrl,
                disambiguator: repo.id,
                title: `Failed to clone connected repository (${tag})`,
                description:
                  'Git shallow clone failed for this repository. If private, add a read-only GitHub PAT or check branch name.',
                evidenceMasked: safeErr,
                recommendation:
                  'Verify repository visibility, default branch name, or attach a read-only Contents PAT in Code & Deps.',
              })
            );
          }
        }
        files = clonedSets.flat();
      }

      if (files.length > 0) {
        scannedFilesForDeepAi = files;
        await reportProgress(78, `Analyzing ${files.length} files, git history & OSV.dev CVEs...`);
        const codeRes = await scanCodeFileEntries(files, {
          cache,
          suppressions: projectInfo.suppressions,
          gitHistoryLogs,
        });
        codeScore = codeRes.overallScore;
        allFindings.push(...codeRes.findings);
        allUpdates.push(...codeRes.checklistUpdates);
        Object.assign(categoryScores, codeRes.categoryScores);
        summary.code = {
          filesScanned: codeRes.filesScanned,
          dependenciesChecked: codeRes.dependenciesChecked,
          vulnerableDependencies: codeRes.vulnerableDependencies,
          reposConnected: projectInfo.repos.length,
          reposCloned: repoSucceededIds.size,
          reposFailed: repoErrors.size,
          gitHistoryScannedRepos: gitHistoryLogs.length,
        };
      } else if (projectInfo.repos.length > 0 && repoErrors.size > 0) {
        codeScore = 50;
      }
    }

    // Proactive Gemini Pre-Persist Critic: filter high-confidence (>=80) static false positives
    // cleanly before saving findings and persist learned suppression rules to PostgreSQL.
    if (resolveGeminiApiKeys(process.env).length > 0 && allFindings.length > 0) {
      const borderline = allFindings
        .filter(
          (f) =>
            (f.severity === 'medium' || f.severity === 'low') &&
            f.ruleId !== 'vulnerable-dependency-cve' &&
            f.ruleId !== 'committed-env-file' &&
            f.ruleId !== 'git-history-deleted-secret'
        )
        .slice(0, 3);
      let criticFilteredCount = 0;
      for (const candidate of borderline) {
        try {
          const critic = await runSecurityFpCritic({
            organizationId: payload.organizationId,
            projectId: payload.projectId,
            userId: payload.userId,
            forceGoogle: true,
            contextData: {
              ruleId: candidate.ruleId,
              filePath: candidate.urlOrFile,
              title: candidate.title,
              evidenceMasked: candidate.evidenceMasked,
              rationaleRequest:
                'Determine whether this static pattern match is a verifiable false positive.',
            },
            ledgerWriter: createDbLedgerWriter(getAppDb()),
            budgetChecker: createDbBudgetChecker(getAppDb()),
          });
          if (critic.output.isLikelyFalsePositive && critic.output.criticConfidence >= 80) {
            criticFilteredCount++;
            const removeIdx = allFindings.indexOf(candidate);
            if (removeIdx >= 0) allFindings.splice(removeIdx, 1);
            await withTenantContext(tenantCtx, async (tx) => {
              await tx.insert(securityRuleFeedback).values({
                organizationId: payload.organizationId,
                projectId: payload.projectId,
                ruleId: candidate.ruleId,
                filePattern: critic.output.recommendedFilePattern,
                learnedSuppressionRegex: critic.output.recommendedExclusionRegex,
                feedbackType: 'false_positive',
                reason: critic.output.rationale,
                criticConfidence: critic.output.criticConfidence,
                isActive: true,
              });
            });
          }
        } catch {
          // non-blocking critic pass
        }
      }
      if (criticFilteredCount > 0) {
        summary.criticFilteredCount = criticFilteredCount;
      }
    }

    // Deep Accuracy Pass: run Gemini-only semantic triage on full audits when findings or risky routes exist
    if (
      payload.scanType === 'full' &&
      resolveGeminiApiKeys(process.env).length > 0 &&
      (allFindings.length > 0 || scannedFilesForDeepAi.length > 0)
    ) {
      await reportProgress(86, 'Running Gemini deep semantic & business-logic review...');
      try {
        const sensitiveRouteSamples = scannedFilesForDeepAi
          .filter((f) =>
            /(?:route|auth|order|payment|checkout|admin|upload|webhook|server|index)\.[jt]sx?$/i.test(
              f.path
            )
          )
          .slice(0, 8)
          .map((f) => ({ path: f.path, excerpt: f.content.slice(0, 600) }));

        const triage = await runSecurityCodeTriage({
          organizationId: payload.organizationId,
          projectId: payload.projectId,
          userId: payload.userId,
          contextData: {
            domain: targetProject.normalizedDomain,
            topFindings: allFindings.slice(0, 20).map((f) => ({
              ruleId: f.ruleId,
              severity: f.severity,
              urlOrFile: f.urlOrFile,
              title: f.title,
            })),
            highRiskFileExcerpts: sensitiveRouteSamples,
          },
          ledgerWriter: createDbLedgerWriter(getAppDb()),
          budgetChecker: createDbBudgetChecker(getAppDb()),
        });
        summary.deepAiTriage = triage.output;
      } catch {
        // non-blocking deep triage
      }
    }

    await reportProgress(92, 'Updating 103 checklist & persisting findings...');

    const combinedScore =
      liveScore !== null && codeScore !== null
        ? Math.round((liveScore + codeScore) / 2)
        : liveScore ?? codeScore ?? 100;
    const grade = scoreToGrade(combinedScore);

    await withTenantContext(tenantCtx, async (tx) => {
      await persistCompletedSecurityRun(tx, {
        organizationId: payload.organizationId,
        projectId: payload.projectId,
        runId: payload.runId,
        overallScore: combinedScore,
        grade,
        categoryScores,
        summary,
        toolVersions: {
          engine: 'assignxperts-security-v1',
          osvApi: 'v1',
          mdnObservatory: 'v2',
        },
        findings: allFindings,
        checklistUpdates: deduplicateChecklistUpdates(allUpdates),
      });

      if (payload.scanType !== 'live' && projectInfo.repos.length > 0) {
        for (const repo of projectInfo.repos) {
          const cloneErr = repoErrors.get(repo.id);
          if (cloneErr) {
            await tx
              .update(securityRepoConnections)
              .set({ lastError: cloneErr, updatedAt: new Date() })
              .where(eq(securityRepoConnections.id, repo.id));
          } else if (repoSucceededIds.has(repo.id)) {
            await tx
              .update(securityRepoConnections)
              .set({ lastScannedAt: new Date(), lastError: null, updatedAt: new Date() })
              .where(eq(securityRepoConnections.id, repo.id));
          }
        }
      }
    });

    return { runId: payload.runId, status: 'completed', overallScore: combinedScore };
  } catch (err) {
    // Scrub any potential credentials from error strings before DB persistence
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = rawMsg
      .replace(/x-access-token:[^\s@]+/gi, 'x-access-token:***')
      .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, 'Basic ***')
      .slice(0, 500);

    await withTenantContext(tenantCtx, async (tx) => {
      await tx
        .update(securityAuditRuns)
        .set({
          status: 'failed',
          errorMessage: safeMsg,
          completedAt: new Date(),
        })
        .where(eq(securityAuditRuns.id, payload.runId));
    });
    throw err;
  }
}
