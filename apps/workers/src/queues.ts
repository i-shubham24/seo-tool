import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { z } from 'zod';

export const QUEUE_NAMES = {
  SYNC: 'sync-queue',
  CRAWL: 'crawl-queue',
  SERP: 'serp-queue',
  CONTENT: 'content-queue',
  REPORT: 'report-queue',
  SECURITY: 'security-queue',
  EVOLVE: 'evolve-queue',
} as const;

export const SyncJobPayloadSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('sync-project-all'),
    projectId: z.string().uuid(),
    organizationId: z.string().min(1),
    userId: z.string().optional(),
    backfillDays: z.number().int().min(1).max(90).optional().default(4),
  }),
  z.object({
    type: z.literal('sync-nightly-all'),
  }),
  z.object({
    type: z.literal('sync-openpagerank'),
    projectId: z.string().uuid().optional(),
    organizationId: z.string().optional(),
  }),
  z.object({
    type: z.literal('autopilot-weekly'),
  }),
  z.object({
    type: z.literal('monday-digest'),
  }),
]);

export type SyncJobPayload = z.infer<typeof SyncJobPayloadSchema>;

export const CrawlJobPayloadSchema = z.object({
  auditRunId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().min(1),
  level: z.enum(['surface', 'full']).default('surface'),
  maxPages: z.number().int().min(10).max(500).default(100),
  disableDiscoveryProbes: z.boolean().default(false),
  fixtureName: z.string().optional(),
});

export type CrawlJobPayload = z.infer<typeof CrawlJobPayloadSchema>;

export const SerpPollMappingSchema = z.object({
  taskId: z.string().min(1),
  trackedKeywordId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().min(1),
  normalizedDomain: z.string().min(1),
  keyword: z.string().min(1),
  country: z.string().length(2),
  language: z.string().min(2),
  device: z.enum(['desktop', 'mobile']),
  depth: z.union([z.literal(10), z.literal(20), z.literal(50), z.literal(100)]),
  locationName: z.string().min(2).max(120).nullable().optional(),
});

export const SerpJobPayloadSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('check-serp-batch'),
    projectId: z.string().uuid().optional(),
    keywordIds: z.array(z.string().uuid()).optional(),
  }),
  z.object({
    type: z.literal('poll-dataforseo-serp'),
    attempt: z.number().int().min(1).max(3).default(1),
    mappings: z.array(SerpPollMappingSchema),
  }),
]);

export type SerpPollMapping = z.infer<typeof SerpPollMappingSchema>;
export type SerpJobPayload = z.infer<typeof SerpJobPayloadSchema>;

export const ContentJobPayloadSchema = z.object({
  projectId: z.string().uuid(),
  organizationId: z.string().min(1),
  userId: z.string().optional(),
  targetKeyword: z.string().min(1).max(200),
  country: z.string().length(2).default('US'),
  language: z.string().min(2).max(10).default('en'),
  forceRefresh: z.boolean().default(false),
});

export type ContentJobPayload = z.infer<typeof ContentJobPayloadSchema>;

export const ReportJobPayloadSchema = z.object({
  reportId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().min(1),
  userId: z.string().optional(),
  reportType: z.enum(['monthly', 'weekly']).default('monthly'),
  periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  analystNotes: z.string().max(4000).optional(),
  regenerateNarrative: z.boolean().default(true),
  /** M9: deliver the finished weekly PDF to the org webhook/email (Monday digest). */
  deliverDigest: z.boolean().default(false),
});

export type ReportJobPayload = z.infer<typeof ReportJobPayloadSchema>;

export const SecurityJobPayloadSchema = z.object({
  runId: z.string().uuid(),
  projectId: z.string().uuid(),
  organizationId: z.string().min(1),
  userId: z.string().min(1),
  scanType: z.enum(['live', 'repo', 'full']),
  inlineFiles: z
    .array(
      z.object({
        path: z.string().min(1).max(300),
        content: z.string().max(512 * 1024),
      })
    )
    .max(50)
    .optional(),
});

export type SecurityJobPayload = z.infer<typeof SecurityJobPayloadSchema>;

export const EvolveJobPayloadSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('nightly-self-audit'),
  }),
  z.object({
    type: z.literal('security-watchdog'),
  }),
  z.object({
    type: z.literal('evaluate-seo-outcomes'),
    organizationId: z.string().min(1),
    projectId: z.string().uuid().optional(),
  }),
  z.object({
    type: z.literal('synthesize-proposal'),
    organizationId: z.string().min(1),
    userId: z.string().optional(),
    projectId: z.string().uuid().optional(),
    suite: z.enum(['seo', 'security', 'platform']),
    proposalKind: z.enum([
      'bug_fix',
      'fp_calibration',
      'skill_tuning',
      'new_check',
      'feature_upgrade',
    ]),
    incidentId: z.string().uuid().optional(),
    goal: z.string().min(5).max(1200),
    targetRepoUrl: z.string().url().optional(),
    createPr: z.boolean().optional().default(false),
  }),
  z.object({
    type: z.literal('run-skill-evals'),
    organizationId: z.string().min(1),
  }),
]);

export type EvolveJobPayload = z.infer<typeof EvolveJobPayloadSchema>;

let sharedRedis: Redis | null = null;

export function getRedisConnection(): Redis {
  if (!sharedRedis) {
    const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
    sharedRedis = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
  }
  return sharedRedis;
}

export async function closeRedisConnection(): Promise<void> {
  if (sharedRedis) {
    await sharedRedis.quit();
    sharedRedis = null;
  }
}

export function createQueues() {
  const connection = getRedisConnection();
  return {
    syncQueue: new Queue<SyncJobPayload>(QUEUE_NAMES.SYNC, { connection }),
    crawlQueue: new Queue<CrawlJobPayload>(QUEUE_NAMES.CRAWL, { connection }),
    serpQueue: new Queue<SerpJobPayload>(QUEUE_NAMES.SERP, { connection }),
    contentQueue: new Queue<ContentJobPayload>(QUEUE_NAMES.CONTENT, { connection }),
    reportQueue: new Queue<ReportJobPayload>(QUEUE_NAMES.REPORT, { connection }),
    securityQueue: new Queue<SecurityJobPayload>(QUEUE_NAMES.SECURITY, { connection }),
    evolveQueue: new Queue<EvolveJobPayload>(QUEUE_NAMES.EVOLVE, { connection }),
  };
}
