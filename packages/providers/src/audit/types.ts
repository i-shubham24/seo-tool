import { z } from 'zod';

export const AuditSeveritySchema = z.enum(['critical', 'warning', 'info']);
export type AuditSeverity = z.infer<typeof AuditSeveritySchema>;

export const AuditDiffStatusSchema = z.enum(['new', 'persisting', 'fixed']);
export type AuditDiffStatus = z.infer<typeof AuditDiffStatusSchema>;

export const AuditLevelSchema = z.enum(['surface', 'full']);
export type AuditLevel = z.infer<typeof AuditLevelSchema>;

export const AuditRunInputSchema = z.object({
  domain: z.string().min(1),
  level: AuditLevelSchema.default('surface'),
  maxPages: z.number().int().min(10).max(500).default(100),
  disableDiscoveryProbes: z.boolean().default(false),
  fixtureName: z.string().optional(),
});

export type AuditRunInput = z.infer<typeof AuditRunInputSchema>;

export const NormalizedAuditIssueSchema = z.object({
  ruleId: z.string().min(1),
  category: z.string().min(1),
  severity: AuditSeveritySchema,
  url: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  recommendation: z.string().optional(),
  fingerprintHash: z.string().length(64),
  metadata: z.record(z.unknown()).default({}),
});

export type NormalizedAuditIssue = z.infer<typeof NormalizedAuditIssueSchema>;

export const NormalizedAuditResultSchema = z.object({
  pagesCrawled: z.number().int().nonnegative(),
  healthScore: z.number().int().min(0).max(100),
  geoScore: z.number().int().min(0).max(100).nullable(),
  orphanPagesCount: z.number().int().nonnegative().default(0),
  hasLlmsTxt: z.boolean().nullable(),
  skippedRulesCount: z.number().int().nonnegative().default(0),
  skippedRuleIds: z.array(z.string()).default([]),
  categoryScores: z.record(z.number()),
  issues: z.array(NormalizedAuditIssueSchema),
});

export type NormalizedAuditResult = z.infer<typeof NormalizedAuditResultSchema>;

export interface AuditProvider {
  runAudit(input: AuditRunInput): Promise<NormalizedAuditResult>;
}

export class AuditBlockedError extends Error {
  readonly exitCode = 3;
  constructor(message = 'Target blocked automated crawling (WAF / bot protection).') {
    super(message);
    this.name = 'AuditBlockedError';
  }
}

export class AuditRedirectError extends Error {
  readonly exitCode = 4;
  constructor(message = 'Start URL redirected to a different domain.') {
    super(message);
    this.name = 'AuditRedirectError';
  }
}

export class AuditUnreachableError extends Error {
  readonly exitCode = 5;
  constructor(message = 'Target domain was unreachable or timed out.') {
    super(message);
    this.name = 'AuditUnreachableError';
  }
}

export class AuditExecutionError extends Error {
  constructor(
    message: string,
    public readonly exitCode: number | null = null
  ) {
    super(message);
    this.name = 'AuditExecutionError';
  }
}
