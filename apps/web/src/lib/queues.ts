import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

let redisClient: Redis | null = null;
let syncQueueInstance: Queue | null = null;
let crawlQueueInstance: Queue | null = null;
let serpQueueInstance: Queue | null = null;
let contentQueueInstance: Queue | null = null;
let reportQueueInstance: Queue | null = null;
let securityQueueInstance: Queue | null = null;
let evolveQueueInstance: Queue | null = null;

function getRedis(): Redis {
  if (!redisClient) {
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    redisClient = new Redis(url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
    });
  }
  return redisClient;
}

export function getRedisClient(): Redis {
  return getRedis();
}

export function getSyncQueue(): Queue {
  if (!syncQueueInstance) {
    syncQueueInstance = new Queue('sync-queue', {
      connection: getRedis(),
    });
  }
  return syncQueueInstance;
}

export async function enqueueProjectSync(payload: {
  projectId: string;
  organizationId: string;
  userId: string;
  backfillDays?: number;
}): Promise<string> {
  const queue = getSyncQueue();
  const job = await queue.add('sync-project-all', {
    type: 'sync-project-all',
    projectId: payload.projectId,
    organizationId: payload.organizationId,
    userId: payload.userId,
    backfillDays: payload.backfillDays ?? 4,
  });
  return job.id ?? 'queued';
}

export function getCrawlQueue(): Queue {
  if (!crawlQueueInstance) {
    crawlQueueInstance = new Queue('crawl-queue', {
      connection: getRedis(),
    });
  }
  return crawlQueueInstance;
}

export async function enqueueSiteAudit(payload: {
  auditRunId: string;
  projectId: string;
  organizationId: string;
  level: 'surface' | 'full';
  maxPages: number;
  disableDiscoveryProbes: boolean;
}): Promise<string> {
  const queue = getCrawlQueue();
  const job = await queue.add('run-squirrelscan-audit', payload);
  return job.id ?? 'queued';
}

export async function enqueueLighthouseScan(payload: {
  projectId: string;
  organizationId: string;
  maxPages: number;
  formFactor: 'mobile' | 'desktop';
}): Promise<string> {
  const job = await getCrawlQueue().add('lighthouse-site-scan', { type: 'lighthouse-site-scan', ...payload }, {
    removeOnComplete: 50,
    removeOnFail: 50,
  });
  return job.id ?? 'queued';
}

/** Page Inspector (spec 13): browser checks on up to 25 pages, in the crawl queue (1 at a time). */
export async function enqueuePageInspection(payload: {
  projectId: string;
  organizationId: string;
  maxPages: number;
  aiReview: boolean;
}): Promise<string> {
  const job = await getCrawlQueue().add('page-inspect', { type: 'page-inspect', ...payload }, {
    removeOnComplete: 50,
    removeOnFail: 50,
  });
  return job.id ?? 'queued';
}

/** True while a page inspection for this project is waiting or running. */
export async function isPageInspectionRunning(projectId: string): Promise<boolean> {
  const jobs = await getCrawlQueue().getJobs(['waiting', 'active', 'delayed'], 0, 50);
  return jobs.some((j) => j?.name === 'page-inspect' && (j.data as { projectId?: string } | undefined)?.projectId === projectId);
}

export function getSerpQueue(): Queue {
  if (!serpQueueInstance) {
    serpQueueInstance = new Queue('serp-queue', {
      connection: getRedis(),
    });
  }
  return serpQueueInstance;
}

export async function enqueueSerpCheck(payload: {
  projectId: string;
  keywordIds?: string[];
}): Promise<string> {
  const queue = getSerpQueue();
  const job = await queue.add('check-serp-batch', {
    type: 'check-serp-batch',
    projectId: payload.projectId,
    ...(payload.keywordIds ? { keywordIds: payload.keywordIds } : {}),
  });
  return job.id ?? 'queued';
}

export function getContentQueue(): Queue {
  if (!contentQueueInstance) {
    contentQueueInstance = new Queue('content-queue', {
      connection: getRedis(),
    });
  }
  return contentQueueInstance;
}

export async function enqueueContentBrief(payload: {
  projectId: string;
  organizationId: string;
  userId: string;
  targetKeyword: string;
  country: string;
  language: string;
  forceRefresh?: boolean;
}): Promise<string> {
  const queue = getContentQueue();
  const job = await queue.add('generate-content-brief', payload);
  return job.id ?? 'queued';
}

export function getReportQueue(): Queue {
  if (!reportQueueInstance) {
    reportQueueInstance = new Queue('report-queue', {
      connection: getRedis(),
    });
  }
  return reportQueueInstance;
}

export async function enqueueMonthlyReport(payload: {
  reportId: string;
  projectId: string;
  organizationId: string;
  userId?: string;
  reportType?: 'monthly' | 'weekly';
  periodStart: string;
  periodEnd: string;
  analystNotes?: string;
  regenerateNarrative?: boolean;
}): Promise<string> {
  const queue = getReportQueue();
  const job = await queue.add('generate-monthly-report', {
    ...payload,
    reportType: payload.reportType ?? 'monthly',
    regenerateNarrative: payload.regenerateNarrative ?? true,
  });
  return job.id ?? 'queued';
}

export function getSecurityQueue(): Queue {
  if (!securityQueueInstance) {
    securityQueueInstance = new Queue('security-queue', {
      connection: getRedis(),
    });
  }
  return securityQueueInstance;
}

export async function enqueueSecurityAudit(payload: {
  runId: string;
  projectId: string;
  organizationId: string;
  userId: string;
  scanType: 'live' | 'repo' | 'full';
  inlineFiles?: Array<{ path: string; content: string }>;
}): Promise<string> {
  const queue = getSecurityQueue();
  const job = await queue.add('run-security-audit', payload, {
    removeOnComplete: 50,
    removeOnFail: 50,
  });
  return job.id ?? 'queued';
}

export function getEvolveQueue(): Queue {
  if (!evolveQueueInstance) {
    evolveQueueInstance = new Queue('evolve-queue', {
      connection: getRedis(),
    });
  }
  return evolveQueueInstance;
}

export async function enqueueEvolveJob(
  payload:
    | { type: 'nightly-self-audit' }
    | { type: 'security-watchdog' }
    | { type: 'evaluate-seo-outcomes'; organizationId: string; projectId?: string }
    | { type: 'run-skill-evals'; organizationId: string }
    | {
        type: 'synthesize-proposal';
        organizationId: string;
        userId?: string;
        projectId?: string;
        suite: 'seo' | 'security' | 'platform';
        proposalKind: 'bug_fix' | 'fp_calibration' | 'skill_tuning' | 'new_check' | 'feature_upgrade';
        incidentId?: string;
        goal: string;
        targetRepoUrl?: string;
        createPr?: boolean;
      }
): Promise<string> {
  const queue = getEvolveQueue();
  const job = await queue.add(payload.type, payload, {
    removeOnComplete: 50,
    removeOnFail: 50,
  });
  return job.id ?? 'queued';
}
