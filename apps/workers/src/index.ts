import { processLighthouseJob, type LighthouseJob } from './workers/lighthouse-worker.js';
import { processPageInspectJob, type PageInspectJob } from './workers/page-inspector-worker.js';
import { config } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Queue, Worker } from 'bullmq';
import { closeDbPools, getAppDb, recordPlatformIncident, withTenantContext } from '@seo/db';
import { organization } from '@seo/db/schema';
import {
  QUEUE_NAMES,
  closeRedisConnection,
  createQueues,
  getRedisConnection,
  type ContentJobPayload,
  type CrawlJobPayload,
  type EvolveJobPayload,
  type ReportJobPayload,
  type SecurityJobPayload,
  type SerpJobPayload,
  type SyncJobPayload,
} from './queues.js';
import { processSyncJob } from './workers/sync-worker.js';
import { processCrawlJob } from './workers/crawl-worker.js';
import { processSerpJob } from './workers/serp-worker.js';
import { processContentJob } from './workers/content-worker.js';
import { processReportJob } from './workers/report-worker.js';
import { processSecurityAuditJob } from './workers/security-worker.js';
import { processEvolveJob } from './workers/evolve-worker.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../../../.env') });

function log(level: 'info' | 'error', msg: string, meta?: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level,
      service: 'seo-workers',
      msg,
      ...meta,
    })
  );
}

async function captureWorkerIncident(
  workerName: string,
  suite: 'seo' | 'security' | 'platform',
  err: Error,
  orgIdHint?: string
) {
  try {
    const db = getAppDb();
    let orgId = orgIdHint;
    if (!orgId) {
      const [first] = await db.select({ id: organization.id }).from(organization).limit(1);
      orgId = first?.id;
    }
    if (!orgId) return;
    await withTenantContext(
      { orgId, userId: 'system-worker', role: 'agency_super_admin' },
      async (tx) => {
        await recordPlatformIncident(tx, {
          organizationId: orgId!,
          suite,
          source: 'worker_exception',
          severity: 'high',
          routeOrWorker: workerName,
          message: err.message,
        });
      }
    );
  } catch {
    // non-fatal incident log guard
  }
}

async function registerCronSchedules() {
  const { syncQueue, serpQueue, evolveQueue } = createQueues();

  // Nightly 02:00 UTC free GSC/GA4/Bing sync
  await syncQueue.upsertJobScheduler(
    'nightly-free-sync',
    { pattern: '0 2 * * *', tz: 'UTC' },
    {
      name: 'sync-nightly-all',
      data: { type: 'sync-nightly-all' },
    }
  );

  // Monthly 1st of month 03:00 UTC OpenPageRank bulk domain authority sync
  await syncQueue.upsertJobScheduler(
    'monthly-openpagerank-sync',
    { pattern: '0 3 1 * *', tz: 'UTC' },
    {
      name: 'sync-openpagerank',
      data: { type: 'sync-openpagerank' },
    }
  );

  // Daily 04:00 UTC rank check. Each keyword's own frequency (daily / weekly /
  // biweekly / monthly) decides whether it is due, so weekly keywords stay weekly.
  // Chain: cache -> OpenSERP (free) -> Serper -> DataForSEO Standard Queue, budget-gated.
  await serpQueue.removeJobScheduler('weekly-serp-check').catch(() => undefined);
  await serpQueue.upsertJobScheduler(
    'daily-serp-check',
    { pattern: '0 4 * * *', tz: 'UTC' },
    {
      name: 'check-serp-batch',
      data: { type: 'check-serp-batch' },
    }
  );

  // Weekly Monday 05:00 UTC project autopilot (sitemap watcher + SEO drift guard)
  await syncQueue.upsertJobScheduler(
    'autopilot-weekly',
    { pattern: '0 5 * * 1', tz: 'UTC' },
    {
      name: 'autopilot-weekly',
      data: { type: 'autopilot-weekly' },
    }
  );

  // Monday 08:00 UTC weekly digest (PDF + webhook/email) for opted-in projects
  await syncQueue.upsertJobScheduler(
    'monday-digest',
    { pattern: '0 8 * * 1', tz: 'UTC' },
    {
      name: 'monday-digest',
      data: { type: 'monday-digest' },
    }
  );

  // Daily 03:30 UTC Self-Improving Evolve audit (SEO outcomes + skill health)
  await evolveQueue.upsertJobScheduler(
    'nightly-evolve-self-audit',
    { pattern: '30 3 * * *', tz: 'UTC' },
    {
      name: 'nightly-self-audit',
      data: { type: 'nightly-self-audit' },
    }
  );

  // Daily 04:30 UTC Zero-Reclone Security Watchdog (TLS expiry + CVE + CSP drift telemetry)
  await evolveQueue.upsertJobScheduler(
    'nightly-security-watchdog',
    { pattern: '30 4 * * *', tz: 'UTC' },
    {
      name: 'security-watchdog',
      data: { type: 'security-watchdog' },
    }
  );

  await Promise.all([syncQueue.close(), serpQueue.close(), evolveQueue.close()]);
}

async function main() {
  const connection = getRedisConnection();

  const digestReportQueue = new Queue<ReportJobPayload>(QUEUE_NAMES.REPORT, { connection });

  const syncWorker = new Worker<SyncJobPayload>(
    QUEUE_NAMES.SYNC,
    async (job) => {
      log('info', 'Processing sync job', { jobId: job.id, name: job.name, data: job.data });
      const result = await processSyncJob(job.data, undefined, {
        enqueueReport: (payload) =>
          digestReportQueue.add('report-weekly-digest', payload, {
            jobId: `weekly-digest-${payload.reportId}`,
            attempts: 2,
            backoff: { type: 'exponential', delay: 60_000 },
          }),
      });
      log('info', 'Completed sync job', { jobId: job.id, result });
      return result;
    },
    {
      connection,
      concurrency: 2,
    }
  );

  syncWorker.on('failed', (job, err) => {
    log('error', 'Sync job failed', {
      jobId: job?.id,
      error: err.message,
    });
  });

  const crawlWorker = new Worker<CrawlJobPayload | LighthouseJob | PageInspectJob>(
    QUEUE_NAMES.CRAWL,
    async (job) => {
      log('info', 'Processing crawl job', { jobId: job.id, data: job.data });
      if (job.name === 'page-inspect') {
        const pi = await processPageInspectJob(job.data);
        log('info', 'Completed page inspection', { jobId: job.id, result: pi });
        return pi;
      }
      if (job.name === 'lighthouse-site-scan') {
        const lh = await processLighthouseJob(job.data);
        log('info', 'Completed Lighthouse scan', { jobId: job.id, result: lh });
        return lh;
      }
      const result = await processCrawlJob(job.data);
      log('info', 'Completed crawl job', { jobId: job.id, result });
      return result;
    },
    {
      connection,
      concurrency: 1, // Strict 1-crawl concurrency to protect VM RAM
    }
  );

  crawlWorker.on('failed', (job, err) => {
    log('error', 'Crawl job failed', {
      jobId: job?.id,
      error: err.message,
    });
  });

  const { serpQueue } = createQueues();

  const serpWorker = new Worker<SerpJobPayload>(
    QUEUE_NAMES.SERP,
    async (job) => {
      log('info', 'Processing serp job', { jobId: job.id, data: job.data });
      const result = await processSerpJob(job.data, {
        circuitStore: connection,
        schedulePollJob: async (pollPayload, delayMs) => {
          await serpQueue.add('poll-dataforseo-serp', pollPayload, {
            delay: delayMs,
          });
        },
      });
      log('info', 'Completed serp job', { jobId: job.id, result });
      return result;
    },
    {
      connection,
      concurrency: 2,
    }
  );

  serpWorker.on('failed', (job, err) => {
    log('error', 'SERP job failed', {
      jobId: job?.id,
      error: err.message,
    });
  });

  const contentWorker = new Worker<ContentJobPayload>(
    QUEUE_NAMES.CONTENT,
    async (job) => {
      log('info', 'Processing content brief job', { jobId: job.id, data: job.data });
      const result = await processContentJob(job.data, {
        circuitStore: connection,
      });
      log('info', 'Completed content brief job', { jobId: job.id, result });
      return result;
    },
    {
      connection,
      concurrency: 1,
    }
  );

  contentWorker.on('failed', (job, err) => {
    log('error', 'Content job failed', {
      jobId: job?.id,
      error: err.message,
    });
  });

  const reportWorker = new Worker<ReportJobPayload>(
    QUEUE_NAMES.REPORT,
    async (job) => {
      log('info', 'Processing report PDF job', { jobId: job.id, data: job.data });
      const result = await processReportJob(job.data);
      log('info', 'Completed report PDF job', { jobId: job.id, result });
      return result;
    },
    {
      connection,
      concurrency: 1,
    }
  );

  reportWorker.on('failed', (job, err) => {
    log('error', 'Report job failed', {
      jobId: job?.id,
      error: err.message,
    });
  });

  const securityWorker = new Worker<SecurityJobPayload>(
    QUEUE_NAMES.SECURITY,
    async (job) => {
      log('info', 'Processing security audit job', {
        jobId: job.id,
        runId: job.data.runId,
        scanType: job.data.scanType,
      });
      const result = await processSecurityAuditJob(job.data);
      log('info', 'Completed security audit job', { jobId: job.id, result });
      return result;
    },
    {
      connection,
      concurrency: 1,
    }
  );

  securityWorker.on('failed', (job, err) => {
    log('error', 'Security audit job failed', {
      jobId: job?.id,
      error: err.message,
    });
    void captureWorkerIncident(
      'security-worker',
      'security',
      err,
      (job?.data as { organizationId?: string } | undefined)?.organizationId
    );
  });

  const evolveWorker = new Worker<EvolveJobPayload>(
    QUEUE_NAMES.EVOLVE,
    async (job) => {
      log('info', 'Processing evolve self-improvement job', {
        jobId: job.id,
        type: job.data.type,
      });
      const result = await processEvolveJob(job.data);
      log('info', 'Completed evolve job', { jobId: job.id, result });
      return result;
    },
    {
      connection,
      concurrency: 1,
    }
  );

  evolveWorker.on('failed', (job, err) => {
    log('error', 'Evolve job failed', {
      jobId: job?.id,
      error: err.message,
    });
    void captureWorkerIncident('evolve-worker', 'platform', err);
  });

  await registerCronSchedules();
  log('info', 'BullMQ workers started', {
    queues: [
      QUEUE_NAMES.SYNC,
      QUEUE_NAMES.CRAWL,
      QUEUE_NAMES.SERP,
      QUEUE_NAMES.CONTENT,
      QUEUE_NAMES.REPORT,
      QUEUE_NAMES.SECURITY,
      QUEUE_NAMES.EVOLVE,
    ],
  });

  const shutdown = async (signal: string) => {
    log('info', 'Shutting down workers', { signal });
    await Promise.all([
      syncWorker.close(),
      crawlWorker.close(),
      serpWorker.close(),
      contentWorker.close(),
      reportWorker.close(),
      securityWorker.close(),
      evolveWorker.close(),
      serpQueue.close(),
      digestReportQueue.close(),
    ]);
    await closeRedisConnection();
    await closeDbPools();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch(async (err) => {
  log('error', 'Worker bootstrap failed', {
    error: err instanceof Error ? err.message : String(err),
  });
  await closeRedisConnection();
  await closeDbPools();
  process.exit(1);
});
