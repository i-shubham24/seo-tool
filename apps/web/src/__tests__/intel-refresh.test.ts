import { beforeEach, describe, expect, it, vi } from 'vitest';

// Spec 15: refresh batches stop at budget/account problems and never hide role errors.

const lookup = vi.fn();

vi.mock('@seo/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@seo/providers')>();
  return { ...actual, lookupIntel: (...args: unknown[]) => lookup(...args) };
});

const { BudgetExceededError, ForbiddenRoleError, ProviderHttpError } = await import('@seo/providers');
const { runIntelBatch } = await import('@/lib/intel-refresh');

const ctx = {
  db: {} as never,
  organizationId: 'org',
  projectId: 'p',
  userId: 'u',
  callerRole: 'agency_analyst' as const,
  forceRefresh: false,
  country: 'AU',
  language: 'en',
};
const reqs = [
  { kind: 'bl_summary' as const, domain: 'a.example' },
  { kind: 'bl_summary' as const, domain: 'b.example' },
  { kind: 'bl_summary' as const, domain: 'c.example' },
];

beforeEach(() => {
  lookup.mockReset();
});

describe('runIntelBatch', () => {
  it('adds up fresh cost and counts cache hits', async () => {
    lookup
      .mockResolvedValueOnce({ cacheHit: true, estimatedCostMicroUsd: 0 })
      .mockResolvedValueOnce({ cacheHit: false, estimatedCostMicroUsd: 24_036 })
      .mockResolvedValueOnce({ cacheHit: false, estimatedCostMicroUsd: 24_036 });
    const out = await runIntelBatch(ctx, reqs);
    expect(out).toEqual({ fresh: 2, cached: 1, costMicroUsd: 48_072, errors: [], stopped: false });
  });

  it('stops at an unverified DataForSEO account instead of trying every lookup', async () => {
    lookup.mockImplementation(async () => {
      throw new ProviderHttpError(403, 'https://api.dataforseo.com', '{"status_code":40104,"status_message":"Please verify your account"}');
    });
    const out = await runIntelBatch(ctx, reqs);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(out.stopped).toBe(true);
    expect(out.errors[0]).toMatch(/not verified/);
  });

  it('stops when the monthly budget is used up', async () => {
    lookup.mockImplementation(async () => {
      throw new BudgetExceededError('cap', 100, 24_000);
    });
    const out = await runIntelBatch(ctx, reqs);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(out.errors[0]).toMatch(/budget/);
  });

  it('carries on after a one-off failure', async () => {
    lookup
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockResolvedValue({ cacheHit: false, estimatedCostMicroUsd: 10 });
    const out = await runIntelBatch(ctx, reqs);
    expect(lookup).toHaveBeenCalledTimes(3);
    expect(out).toMatchObject({ fresh: 2, stopped: false });
    expect(out.errors).toEqual(['Could not load backlink summary for a.example.']);
  });

  it('rethrows role errors so the route answers 403', async () => {
    lookup.mockImplementation(async () => {
      throw new ForbiddenRoleError('clients cannot');
    });
    await expect(runIntelBatch(ctx, reqs)).rejects.toBeInstanceOf(ForbiddenRoleError);
  });
});
