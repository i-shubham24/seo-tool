import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import {
  createPostgresSecurityIntelCache,
  decryptSecret,
  getAppDb,
  persistCompletedSecurityRun,
  withTenantContext,
} from '@seo/db';
import {
  projects,
  securityAuditRuns,
  securityRepoConnections,
} from '@seo/db/schema';
import {
  collectCodeFilesFromDirectory,
  deduplicateChecklistUpdates,
  runLiveSecurityScan,
  scanCodeFileEntries,
  scoreToGrade,
  type CodeFileEntry,
  type SecurityChecklistUpdate,
  type SecurityFinding,
} from '@seo/providers/security';
import type { SecurityJobPayload } from '../queues.js';

const execFileAsync = promisify(execFile);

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

async function shallowCloneAndCollectFiles(input: {
  repoUrl: string;
  branch: string;
  plainToken?: string | null;
}): Promise<CodeFileEntry[]> {
  const safeUrl = validateGitRepoCloneUrl(input.repoUrl);
  const safeBranch = input.branch.replace(/[^a-zA-Z0-9._/-]/g, '') || 'main';
  const tempDir = await mkdtemp(join(tmpdir(), 'ax-sec-clone-'));

  try {
    const args: string[] = [];
    if (input.plainToken) {
      const basic = Buffer.from(`x-access-token:${input.plainToken}`, 'utf8').toString(
        'base64'
      );
      args.push('-c', `http.extraHeader=Authorization: Basic ${basic}`);
    }
    args.push(
      'clone',
      '--depth=1',
      '--single-branch',
      '--branch',
      safeBranch,
      '--',
      safeUrl,
      tempDir
    );

    await execFileAsync('git', args, {
      timeout: 45_000,
      maxBuffer: 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    });

    return await collectCodeFilesFromDirectory(tempDir);
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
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

    return { proj, repos };
  });

  if (!projectInfo.proj) {
    throw new Error(`Project ${payload.projectId} not found`);
  }
  const targetProject = projectInfo.proj;

  try {
    const allFindings: SecurityFinding[] = [];
    const allUpdates: SecurityChecklistUpdate[] = [];
    const categoryScores: Record<string, number> = {};
    const summary: Record<string, unknown> = { scanType: payload.scanType };

    let liveScore: number | null = null;
    let codeScore: number | null = null;

    if (payload.scanType === 'live' || payload.scanType === 'full') {
      const live = await runLiveSecurityScan(targetProject.normalizedDomain, {
        cache,
      });
      liveScore = live.overallScore;
      allFindings.push(...live.findings);
      allUpdates.push(...live.checklistUpdates);
      Object.assign(categoryScores, live.categoryScores);
      summary.live = live.summary;
    }

    if (payload.scanType === 'repo' || payload.scanType === 'full') {
      let files: CodeFileEntry[] = payload.inlineFiles ?? [];
      if (files.length === 0 && projectInfo.repos.length > 0) {
        const clonedSets = await Promise.all(
          projectInfo.repos.map(async (repo) => {
            let plainToken: string | null = null;
            if (repo.encryptedToken && repo.encryptionIv && repo.encryptionAuthTag) {
              plainToken = decryptSecret({
                encryptedRefreshToken: repo.encryptedToken,
                encryptionIv: repo.encryptionIv,
                encryptionAuthTag: repo.encryptionAuthTag,
              });
            }
            const repoFiles = await shallowCloneAndCollectFiles({
              repoUrl: repo.repoUrl,
              branch: repo.defaultBranch,
              plainToken,
            });
            const multi = projectInfo.repos.length > 1;
            const rawTag = repo.repoLabel?.trim() || repo.repoRole || 'repo';
            const tag = rawTag.replace(/[^a-zA-Z0-9_-]/g, '-');
            return repoFiles.map((f) => ({
              path: multi ? `${tag}/${f.path}` : f.path,
              content: f.content,
            }));
          })
        );
        files = clonedSets.flat();
      }

      if (files.length > 0) {
        const codeRes = await scanCodeFileEntries(files, { cache });
        codeScore = codeRes.overallScore;
        allFindings.push(...codeRes.findings);
        allUpdates.push(...codeRes.checklistUpdates);
        Object.assign(categoryScores, codeRes.categoryScores);
        summary.code = {
          filesScanned: codeRes.filesScanned,
          dependenciesChecked: codeRes.dependenciesChecked,
          vulnerableDependencies: codeRes.vulnerableDependencies,
        };
      }
    }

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
        await tx
          .update(securityRepoConnections)
          .set({ lastScannedAt: new Date(), lastError: null, updatedAt: new Date() })
          .where(eq(securityRepoConnections.projectId, targetProject.id));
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
