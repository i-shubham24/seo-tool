import { ZodError } from 'zod';
import {
  BudgetExceededError,
  ForbiddenRoleError,
  ProviderHttpError,
  describeDataForSeoError,
  lookupIntel,
  type IntelRequest,
  type WaterfallCallerRole,
} from '@seo/providers';
import type { Database } from '@seo/db';

export interface IntelRefreshOutcome {
  /** Lookups answered by DataForSEO this time. */
  fresh: number;
  /** Lookups answered from the shared cache ($0). */
  cached: number;
  costMicroUsd: number;
  errors: string[];
  /** True when the run stopped early (budget or account problem). */
  stopped: boolean;
}

export interface IntelRefreshContext {
  db: Database;
  organizationId: string;
  projectId: string;
  userId: string;
  callerRole: WaterfallCallerRole;
  forceRefresh: boolean;
  country: string;
  language: string;
}

const LABELS: Record<IntelRequest['kind'], string> = {
  labs_competitors: 'competitor suggestions',
  labs_overview: 'traffic overview',
  labs_history: 'traffic history',
  labs_top_pages: 'top pages',
  labs_kw_shared: 'shared keywords',
  labs_kw_missing: 'missing keywords',
  bl_summary: 'backlink summary',
  bl_history: 'backlink history',
  bl_ref_live: 'referring domains',
  bl_ref_lost: 'lost referring domains',
  bl_new: 'new backlinks',
  bl_anchors: 'anchors',
  bl_pages: 'top linked pages',
  bl_gap: 'link opportunities',
};

function describe(req: IntelRequest): string {
  const who = 'domain' in req ? req.domain : req.competitor;
  return `${LABELS[req.kind]} for ${who}`;
}

/**
 * Runs intel lookups one by one (cache first, then budget-checked DataForSEO).
 * Stops at the first budget or account problem so a misconfigured account never
 * burns through a batch; other failures are reported and the batch continues.
 */
export async function runIntelBatch(
  ctx: IntelRefreshContext,
  requests: IntelRequest[]
): Promise<IntelRefreshOutcome> {
  const out: IntelRefreshOutcome = { fresh: 0, cached: 0, costMicroUsd: 0, errors: [], stopped: false };
  for (const request of requests) {
    try {
      const res = await lookupIntel({ ...ctx, request });
      if (res.cacheHit) out.cached += 1;
      else {
        out.fresh += 1;
        out.costMicroUsd += res.estimatedCostMicroUsd;
      }
    } catch (err) {
      if (err instanceof ForbiddenRoleError) throw err;
      if (err instanceof BudgetExceededError) {
        out.errors.push('The monthly API budget for this client is used up. Raise it in settings or wait for next month.');
        out.stopped = true;
        break;
      }
      const account = describeDataForSeoError(err);
      if (account) {
        out.errors.push(account);
        out.stopped = true;
        break;
      }
      if (err instanceof ZodError) {
        console.error('[intel] unexpected DataForSEO shape', request.kind, err.issues.slice(0, 3));
        out.errors.push(`DataForSEO sent ${describe(request)} in an unexpected format.`);
        continue;
      }
      if (err instanceof ProviderHttpError) {
        console.error('[intel] provider HTTP', request.kind, err.status);
        out.errors.push(`DataForSEO returned HTTP ${err.status} for ${describe(request)}.`);
        continue;
      }
      console.error('[intel] lookup failed', request.kind, err instanceof Error ? err.message : err);
      out.errors.push(`Could not load ${describe(request)}.`);
    }
  }
  return out;
}
